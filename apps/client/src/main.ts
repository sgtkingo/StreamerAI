import { t, language, setLanguage } from "./i18n.js";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  session,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  discoverServers,
  registeredWarpTeam,
  ServerConnectionError,
  verifyDiscoveredServer,
} from "@streamer-ai/discovery";
import {
  isSafeExternalUrl,
  isServerNavigation,
  isServerMicrophoneRequest,
  isTrustedShellFrame,
  parseConnectionInput,
  REMOTE_WEB_PREFERENCES,
  resolveCloudConnection,
} from "./security.js";
import {
  configureWarp,
  loadClientState,
  saveClientState,
  savedWarpFor,
  savedGrantFor,
} from "./settings.js";
import { WarpPanel } from "./warp-panel.js";
import type {
  ClientState,
  RecoveryStatus,
  WarpConfiguration,
} from "./types.js";
import { ClientUpdater } from "./updates.js";
import type { ServerAnnouncement } from "@streamer-ai/discovery";
import {
  downloadWarp,
  enrollWarp,
  readWarpStatus,
  validTeam,
  warpCommands,
  watchWarp,
} from "./warp-setup.js";
import { pairWithWarp, retryDelay } from "./warp-pairing.js";
import { windowsLocation } from "./location.js";
import {
  resolveChoice,
  serverChoices,
  LOCAL_SERVER,
  LOCAL_SETUP,
  launchRequest,
} from "./server-choice.js";
import { CliConnection } from "./cli-connection.js";
import { connectionError } from "./connection-error.js";

const directory = __dirname;
const shellUrl = pathToFileURL(join(directory, "renderer.html")).href;
const smokeUrl = !app.isPackaged
  ? process.env.STREAMERAI_CLIENT_SMOKE_URL
  : undefined;
if (smokeUrl && process.env.STREAMERAI_CLIENT_SMOKE_STATE)
  app.setPath("userData", process.env.STREAMERAI_CLIENT_SMOKE_STATE);
let chooser: BrowserWindow | null = null,
  remote: BrowserWindow | null = null;
const shutdownDuration = 600;
let shutdown: "idle" | "animating" | "ready" = "idle";

app.on("before-quit", (event) => {
  if (shutdown === "ready") return;
  const visible = [remote, chooser].filter(
    (win): win is BrowserWindow =>
      !!win &&
      !win.isDestroyed() &&
      win.isVisible() &&
      !win.webContents.isDestroyed(),
  );
  if (!visible.length) return;
  event.preventDefault();
  if (shutdown === "animating") return;
  shutdown = "animating";
  setTimeout(() => {
    shutdown = "ready";
    app.quit();
  }, shutdownDuration);
  for (const win of visible)
    win.webContents.send("client:shutdown", shutdownDuration);
});

function animateWindowExit(win: BrowserWindow) {
  win.on("close", (event) => {
    if (shutdown === "ready" || !win.isVisible()) return;
    if (
      win !== remote &&
      (win !== chooser || remote || process.platform === "darwin")
    )
      return;
    event.preventDefault();
    if (shutdown === "idle") app.quit();
  });
}
let state: ClientState;
let settingsFile = "";
let pendingLink = launchRequest(process.argv);
let scanning: Promise<ServerAnnouncement[]> | null = null;
let updater: ClientUpdater | null = null;
let starting = true;
let pendingServer: { id: number; url: string } | null = null;
let locationPending = false;
let settingUpWarp = false;
let warpPanel: WarpPanel | undefined;
let watchTimer: ReturnType<typeof setInterval> | undefined;

async function updateState(next: ClientState) {
  await saveClientState(settingsFile, next);
  state = next;
  for (const kind of ["microphone", "location"] as const) {
    const reset = Menu.getApplicationMenu()?.getMenuItemById("reset-" + kind);
    if (reset) reset.enabled = !!state[kind];
  }
  chooser?.webContents.send("client:state", state);
}

async function setGrant(
  kind: "microphone" | "location",
  grant: ClientState["microphone"],
) {
  if (connecting) await connecting.catch(() => undefined);
  if (connecting || (grant && !savedGrantFor(grant, state.selected))) return;
  connecting = updateState({ ...state, [kind]: grant });
  try {
    await connecting;
  } catch {
    dialog.showErrorBox(
      kind === "location" ? t("Device location") : t("Voice search"),
      kind === "location"
        ? t("Could not save location permission.")
        : t("Could not save microphone permission."),
    );
  } finally {
    connecting = null;
  }
}

function publishWarp() {
  if (warpPanel?.screen && (!chooser || (!smokeUrl && !chooser.isVisible())))
    showChooser();
  chooser?.webContents.send("client:warp", warpPanel?.screen ?? null);
}

// A loaded web app can lose its tunnel without navigating. Keep that
// window (including any playback position) while reconnecting the VPN.
function watchTunnel(window: BrowserWindow) {
  clearInterval(watchTimer);
  watchTimer = undefined;
  const { selected, warp } = state;
  if (!selected || !warp || !["win32", "linux"].includes(process.platform))
    return;
  const active = (): boolean =>
    watchTimer === timer &&
    remote === window &&
    !connecting &&
    !settingUpWarp &&
    !recovery &&
    !chooser?.isVisible();
  const timer = watchWarp(
    active,
    async () => {
      try {
        await verifyDiscoveredServer(selected.url, {
          expectedServerId: selected.serverId,
          fetch: net.fetch as typeof fetch,
        });
        return true;
      } catch (reason) {
        const error = connectionError(reason);
        if (
          error instanceof ServerConnectionError &&
          error.kind === "identity" &&
          active()
        ) {
          clearInterval(timer);
          watchTimer = undefined;
          showError(error);
        }
        return false;
      }
    },
    async () => {
      try {
        await connect(selected.url, selected.serverId, undefined, window);
      } catch (reason) {
        if (remote === window) showError(reason);
      }
    },
  );
  watchTimer = timer;
  window.once("closed", () => clearInterval(timer));
}
let recovery: {
  server: ServerAnnouncement;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  status: RecoveryStatus;
} | null = null;

let discovered = new Map<string, ServerAnnouncement[]>();
/** LAN discovery plus the local server, which multicast does not announce. */
async function findServers(): Promise<ServerAnnouncement[]> {
  const [lan, local] = await Promise.allSettled([
    discoverServers(),
    verifyDiscoveredServer(LOCAL_SERVER, {
      fetch: net.fetch as typeof fetch,
      timeoutMs: 2500,
    }),
  ]);
  const found = lan.status === "fulfilled" ? lan.value : [];
  if (local.status === "fulfilled") found.unshift(local.value);
  discovered = serverChoices(found, state.selected);
  return [...discovered.values()].map((choices) => choices[0]!);
}
let connecting: Promise<void> | null = null;
app.enableSandbox();
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", (_event, argv) => {
  const value = launchRequest(argv);
  if (starting) {
    if (value) pendingLink = value;
    return;
  }
  if (value) void launch(value);
  else if (remote && !remote.isDestroyed()) {
    remote.show();
    remote.focus();
  } else showChooser();
});
app.on("open-url", (event, value) => {
  event.preventDefault();
  if (starting) pendingLink = value;
  else void connectChoice(value).catch(showError);
});

function showError(error: unknown) {
  if (smokeUrl) {
    console.error(error);
    app.exit(1);
    return;
  }
  void dialog.showMessageBox({
    type: "error",
    title: t("StreamerAI connection"),
    message:
      error instanceof Error
        ? t(error.message)
        : t("The home server could not be opened."),
  });
  showChooser();
}
function showChooser() {
  if (!chooser || chooser.isDestroyed()) {
    chooser = new BrowserWindow({
      width: 880,
      height: 700,
      minWidth: 420,
      minHeight: 520,
      backgroundColor: "#101011",
      title: t("StreamerAI — Choose home server"),
      icon: join(directory, "icon.png"),
      show: !smokeUrl,
      fullscreen: process.platform === "win32" || process.platform === "linux",
      webPreferences: {
        ...REMOTE_WEB_PREFERENCES,
        partition: "client-shell",
        additionalArguments: ["--streamer-lang=" + language()],
        preload: join(directory, "preload.cjs"),
      },
    });
    chooser.webContents.on("will-navigate", (event, target) => {
      if (target !== shellUrl) event.preventDefault();
    });
    chooser.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    chooser.webContents.on("did-finish-load", publishRecovery);
    chooser.webContents.on("did-finish-load", publishWarp);
    const current = chooser;
    animateWindowExit(current);
    current.on("closed", () => {
      if (chooser !== current) return;
      chooser = null;
      warpPanel?.cancel();
      stopRecovery();
      if (!remote && !starting && process.platform !== "darwin") app.quit();
    });
    void chooser.loadURL(shellUrl);
  }
  if (!smokeUrl) chooser.show();
  chooser.focus();
}
function trusted(event: IpcMainInvokeEvent) {
  if (
    !chooser ||
    event.sender !== chooser.webContents ||
    !isTrustedShellFrame(event.senderFrame, shellUrl)
  )
    throw new Error(t("This operation is only available in server selection."));
}
function connect(
  input: string,
  expected?: string,
  signal?: AbortSignal,
  live?: BrowserWindow,
): Promise<void> {
  if (connecting)
    return Promise.reject(
      new Error(t("A server change is already in progress.")),
    );
  connecting = openServer(input, expected, signal, live)
    .catch((error: unknown) => {
      throw connectionError(error);
    })
    .finally(() => {
      connecting = null;
    });
  return connecting;
}
async function launch(input: string) {
  if (input !== LOCAL_SETUP) return connectChoice(input).catch(showError);
  stopRecovery();
  await connecting?.catch(() => undefined);
  try {
    await connect(LOCAL_SETUP);
  } catch {
    // Setup can only open the fixed, local HTTPS administration page.
    await shell.openExternal(LOCAL_SERVER + "/admin").catch(showError);
    if (!remote && !chooser) app.quit();
  }
}
async function connectChoice(input: string, expected?: string) {
  if (recovery) {
    stopRecovery();
    await connecting?.catch(() => undefined);
  }
  await connect(input, expected);
}
function publishRecovery() {
  if (chooser && !chooser.isDestroyed())
    chooser.webContents.send("client:recovery", recovery?.status ?? null);
}
function stopRecovery() {
  if (!recovery) return;
  warpPanel?.cancel();
  clearTimeout(recovery.timer);
  recovery.controller.abort();
  recovery = null;
  publishRecovery();
}
function startRecovery(server: ServerAnnouncement, error?: Error) {
  stopRecovery();
  recovery = {
    server,
    controller: new AbortController(),
    status: { server: server.name, state: "waiting", attempt: 0 },
  };
  showChooser();
  if (error) waitForRetry(recovery, error);
  else void retryConnection();
}
function waitForRetry(current: NonNullable<typeof recovery>, error: unknown) {
  const kind =
    error instanceof ServerConnectionError ? error.kind : "unavailable";
  current.status = {
    ...current.status,
    state:
      kind === "access"
        ? "access"
        : kind === "identity"
          ? "blocked"
          : "waiting",
    detail:
      error instanceof ServerConnectionError ? t(error.message) : undefined,
  };
  if (kind !== "identity") {
    const delay = retryDelay(current.status.attempt);
    current.timer = setTimeout(() => void retryConnection(), delay);
  }
  publishRecovery();
}
async function retryConnection() {
  const current = recovery;
  if (!current || current.status.state === "checking") return;
  clearTimeout(current.timer);
  current.status = {
    server: current.server.name,
    state: "checking",
    attempt: current.status.attempt + 1,
  };
  publishRecovery();
  try {
    await connecting?.catch(() => undefined);
    if (recovery !== current) return;
    await connect(
      current.server.url,
      current.server.serverId,
      current.controller.signal,
    );
    if (recovery === current) stopRecovery();
  } catch (error) {
    if (recovery === current) waitForRetry(current, error);
  }
}
async function openServer(
  input: string,
  expected?: string,
  signal?: AbortSignal,
  live?: BrowserWindow,
) {
  const setup = input === LOCAL_SETUP;
  const resolved = await resolveCloudConnection(
    setup ? LOCAL_SERVER : input,
    net.fetch as typeof fetch,
    signal,
  );
  signal?.throwIfAborted();
  if (live && remote !== live) return;
  const parsed = parseConnectionInput(resolved);
  const savedWarp = savedWarpFor(state, resolved, parsed.url, expected);
  if (savedWarp) {
    parsed.requiresWarp = true;
    parsed.warpTeam = savedWarp.team;
  }
  const id =
    expected ??
    parsed.expectedServerId ??
    (parsed.url === state.selected?.url ? state.selected.serverId : undefined);
  const verify = (url: string, expectedServerId?: string, abort = signal) =>
    verifyDiscoveredServer(url, {
      expectedServerId,
      fetch: net.fetch as typeof fetch,
      signal: abort,
    });
  let announcement: ServerAnnouncement;
  let warp: ClientState["warp"];
  if (parsed.requiresWarp) {
    if (settingUpWarp)
      throw Error(t("Cloudflare One setup is already in progress."));
    settingUpWarp = true;
    let preferenceWrite = Promise.resolve();
    const panel = new WarpPanel(
      parsed.url,
      parsed.warpTeam,
      parsed.warpTeam && ["win32", "linux"].includes(process.platform)
        ? (savedWarp?.autoConnect ?? true)
        : undefined,
      publishWarp,
      !!live,
      savedWarp && id
        ? (enabled) => {
            // Persist an opt-out even if verification fails or the user cancels.
            // Serialize rapid toggles before releasing the connection lock.
            preferenceWrite = preferenceWrite
              .then(() =>
                updateState(
                  configureWarp(state, {
                    serverId: id,
                    url: parsed.url,
                    team: savedWarp.team ?? "",
                    autoConnect: enabled,
                  }),
                ),
              )
              .catch(showError);
          }
        : undefined,
    );
    warpPanel = panel;
    const abort = panel.controller.signal;
    try {
      if (
        !parsed.warpTeam &&
        !savedWarp &&
        ["win32", "linux"].includes(process.platform)
      ) {
        const answer = await panel.ask(
          t("Which organization do you use?"),
          t(
            "This invitation has no team name. Enter the name provided by the server owner, or set up Cloudflare One manually.",
          ),
          [t("Cancel"), t("Set up manually"), t("Use this team")],
          { phase: "signin", enterTeam: true },
        );
        if (answer === 0) return;
        parsed.warpTeam = panel.team;
      }
      const result = await pairWithWarp(
        parsed,
        {
          ...warpCommands(abort),
          ask: panel.ask,
          pending: panel.pending,
          signal: abort,
          openClient:
            process.platform === "win32"
              ? async () => {
                  const executable = join(
                    process.env.ProgramFiles ?? "C:\\Program Files",
                    "Cloudflare",
                    "Cloudflare WARP",
                    "Cloudflare WARP.exe",
                  );
                  if (await shell.openPath(executable))
                    throw Error(t("Client unavailable."));
                }
              : undefined,
          install: async () => {
            const file = await downloadWarp(
              app.getPath("temp"),
              net.fetch as typeof fetch,
              panel.progress,
              abort,
            );
            abort.throwIfAborted();
            if (await shell.openPath(file))
              throw Error(t("Installer unavailable."));
          },
          open: (url) => shell.openExternal(url),
          copy: (command) => clipboard.writeText(command),
          verify: () => verify(parsed.url, id, abort),
        },
        savedWarp ? panel : undefined,
      );
      if (!result || abort.aborted) {
        return;
      }
      announcement = result.server;
      parsed.invitation = result.invitation;
      warp = { team: parsed.warpTeam, autoConnect: panel.autoConnect === true };
    } catch (error) {
      if (abort.aborted) return;
      throw error;
    } finally {
      warpPanel = undefined;
      publishWarp();
      if (live && remote === live && abort.aborted) {
        chooser?.hide();
        live.focus();
      }
      await preferenceWrite;
      settingUpWarp = false;
    }
  } else {
    announcement = await resolveChoice(
      parsed.url,
      id,
      !signal && expected && !parsed.invitation
        ? (discovered.get(expected) ?? [])
        : [],
      verify,
    );
  }
  if (setup && announcement.url !== LOCAL_SERVER)
    throw Error("Unexpected local server address");
  const saved = state.selected;
  if (
    !setup &&
    !parsed.requiresWarp &&
    !id &&
    saved?.serverId === announcement.serverId &&
    saved.url !== announcement.url &&
    (saved.url.startsWith("https:") || announcement.url.startsWith("http:"))
  ) {
    // Cookies belong to the paired origin. Reuse it if it still verifies.
    try {
      announcement = await verify(saved.url, saved.serverId);
      warp = state.warp;
    } catch {
      /* The entered address already verified. */
    }
  }
  signal?.throwIfAborted();
  if (live) {
    if (remote === live) {
      chooser?.hide();
      live.focus();
    }
    return;
  }
  const current = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: "#000000",
    title: announcement.name,
    icon: join(directory, "icon.png"),
    show: false,
    fullscreen: process.platform === "win32" || process.platform === "linux",
    webPreferences: {
      ...REMOTE_WEB_PREFERENCES,
      partition: "persist:streamerai-server",
      preload: join(directory, "remote-preload.cjs"),
      additionalArguments: ["--streamer-local=" + LOCAL_SERVER],
    },
  });
  pendingServer = { id: current.webContents.id, url: announcement.url };
  animateWindowExit(current);
  current.webContents.on("will-navigate", (event, target) => {
    if (!isServerNavigation(target, announcement.url)) {
      event.preventDefault();
      if (isSafeExternalUrl(target)) void shell.openExternal(target);
    }
  });
  let blockedRedirect: ServerConnectionError | undefined;
  current.webContents.on(
    "will-redirect",
    (event, target, _inPlace, mainFrame) => {
      if (isServerNavigation(target, announcement.url)) return;
      event.preventDefault();
      if (mainFrame) {
        blockedRedirect = new ServerConnectionError(
          t(
            "The server redirected to a different address. Verify its URL before reconnecting.",
          ),
          "identity",
        );
        recoverFromNavigation(blockedRedirect);
      }
    },
  );
  current.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  current.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  current.on("closed", () => {
    if (remote === current) {
      remote = null;
      app.quit();
    }
  });
  function recoverFromNavigation(error: Error) {
    if (remote !== current) return;
    remote = null;
    startRecovery(announcement, error);
    current.destroy();
  }
  current.webContents.on(
    "did-fail-load",
    (_event, code, description, _url, mainFrame) => {
      if (!mainFrame || code === -3) return;
      recoverFromNavigation(connectionError(new Error(description)));
    },
  );
  let status = 0;
  const recordStatus = (_event: Electron.Event, _url: string, code: number) => {
    status = code;
    if (code >= 500 || code === 401 || code === 403)
      recoverFromNavigation(navigationStatus(code));
  };
  current.webContents.on("did-navigate", recordStatus);
  const stopLoading = () => current.webContents.stop();
  signal?.addEventListener("abort", stopLoading, { once: true });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const destination = new URL(announcement.url);
    if (setup) destination.pathname = "/admin";
    if (parsed.invitation)
      destination.hash = new URLSearchParams({
        connect: parsed.invitation,
        serverId: announcement.serverId,
      }).toString();
    await Promise.race([
      current.loadURL(
        parsed.invitation || setup ? destination.href : announcement.url,
      ),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () =>
            reject(new Error(t("The home server took too long to respond."))),
          20_000,
        );
      }),
    ]);
    if (status >= 400) throw navigationStatus(status);
    signal?.throwIfAborted();
    if (
      !signal ||
      !state.selected ||
      warp?.autoConnect !== state.warp?.autoConnect
    ) {
      const nextState = {
        clientId: state.clientId,
        selected: announcement,
        location: savedGrantFor(state.location, announcement),
        microphone: savedGrantFor(state.microphone, announcement),
        warp,
      };
      await updateState(nextState);
    }
    const prior = remote;
    remote = current;
    cliConnection?.close();
    cliConnection =
      announcement.url === LOCAL_SERVER
        ? new CliConnection(current, announcement.serverId)
        : undefined;
    if (cliConnection) {
      const connection = cliConnection;
      current.once("closed", () => connection.close());
      void connection.restore();
    }
    watchTunnel(current);
    if (!smokeUrl) current.show();
    chooser?.hide();
    prior?.destroy();
  } catch (error) {
    if (!current.isDestroyed()) current.destroy();
    throw blockedRedirect ?? error;
  } finally {
    clearTimeout(timeout);
    pendingServer = null;
    signal?.removeEventListener("abort", stopLoading);
  }
}

let cliConnection: CliConnection | undefined;

function navigationStatus(code: number) {
  return new ServerConnectionError(
    t("The home server could not open StreamerAI (HTTP {0}).", code),
    code === 401 || code === 403 ? "access" : "unavailable",
  );
}

app
  .whenReady()
  .then(async () => {
    setLanguage(app.getPreferredSystemLanguages());
    settingsFile = join(app.getPath("userData"), "client-settings.json");
    state = await loadClientState(settingsFile);
    await saveClientState(settingsFile, state);
    app.setAsDefaultProtocolClient("streamerai");
    const remoteSession = session.fromPartition("persist:streamerai-server");
    const trustedRemote = (event: IpcMainInvokeEvent) =>
      !!state.selected &&
      !!remote &&
      event.sender === remote.webContents &&
      !!event.senderFrame &&
      event.senderFrame.parent === null &&
      isServerNavigation(event.senderFrame.url, state.selected.url);
    ipcMain.handle("desktop:network", async (event, ports: unknown) => {
      if (
        !trustedRemote(event) ||
        state.selected?.url !== LOCAL_SERVER ||
        !Array.isArray(ports) ||
        ports.length !== 3 ||
        new Set(ports).size !== 3 ||
        ports.some(
          (port) => !Number.isInteger(port) || port < 1024 || port > 65535,
        )
      )
        return false;
      const windows = process.platform === "win32";
      if (!windows && process.platform !== "linux") return false;
      const program = windows
        ? join(
            process.env.ProgramW6432 ??
              process.env.ProgramFiles ??
              "C:\\Program Files",
            "StreamerAI",
            "setup",
            "StreamerAI-Setup.exe",
          )
        : "/usr/bin/streamerai-launch";
      return new Promise<boolean>((resolve) => {
        const dialog = spawn(
          program,
          ["--network", "--ports", ports.join(",")],
          { stdio: "ignore", detached: true },
        );
        dialog.once("error", () => resolve(false));
        dialog.once("spawn", () => {
          dialog.unref();
          resolve(true);
        });
      });
    });
    ipcMain.handle("desktop:cli", (event, name: unknown, action: unknown) => {
      if (
        !trustedRemote(event) ||
        state.selected?.url !== LOCAL_SERVER ||
        !cliConnection ||
        (name !== "codex" && name !== "claude") ||
        (action !== "inspect" &&
          action !== "pick" &&
          action !== "connect" &&
          action !== "disconnect")
      )
        return "failed";
      return cliConnection.run(name, action);
    });
    let confirmingQuit = false;
    ipcMain.handle("client:confirm-quit", async (event) => {
      const server = trustedRemote(event);
      if (!server) trusted(event);
      const parent = server ? remote : chooser;
      if (!parent || confirmingQuit) return;
      confirmingQuit = true;
      try {
        const answer = await dialog.showMessageBox(parent, {
          type: "question",
          message: t("Quit StreamerAI?"),
          buttons: [t("Cancel"), t("Quit StreamerAI")],
          defaultId: 0,
          cancelId: 0,
        });
        if (
          answer.response === 1 &&
          !parent.isDestroyed() &&
          parent === (server ? remote : chooser)
        )
          app.quit();
      } finally {
        confirmingQuit = false;
      }
    });
    ipcMain.handle("desktop:quit", (event) => {
      if (trustedRemote(event)) app.quit();
    });
    ipcMain.handle("desktop:choose-server", (event) => {
      if (trustedRemote(event)) showChooser();
    });
    const supportsWarp =
      process.platform === "win32" || process.platform === "linux";
    ipcMain.handle("desktop:warp-team", async (event) => {
      if (!supportsWarp || !trustedRemote(event) || !remote || settingUpWarp)
        return;
      settingUpWarp = true;
      try {
        const team = await registeredWarpTeam();
        if (!team || !trustedRemote(event)) return;
        // A selected server must never silently learn the PC's organization.
        const origin = new URL(event.senderFrame!.url).origin;
        const answer = await dialog.showMessageBox(remote, {
          type: "question",
          title: "Cloudflare One",
          message: t("Use the team {0} in StreamerAI?", team),
          detail: t(
            "Share this team name with {0} to fill in the invitation form. Review it before saving.",
            origin,
          ),
          buttons: [t("Cancel"), t("Use team")],
          defaultId: 0,
          cancelId: 0,
        });
        if (answer.response === 1 && trustedRemote(event)) return team;
      } finally {
        settingUpWarp = false;
      }
    });
    let warpCheck: ReturnType<typeof readWarpStatus> | undefined;
    ipcMain.handle("desktop:warp-status", (event) => {
      if (!supportsWarp || !trustedRemote(event)) return "unknown";
      // Share a single short-lived check across repeated requests from the page.
      warpCheck ??= readWarpStatus().finally(() => {
        setTimeout(() => {
          warpCheck = undefined;
        }, 1500);
      });
      return warpCheck;
    });
    ipcMain.handle(
      "desktop:warp",
      async (event, action: unknown, team: unknown) => {
        if (
          process.platform !== "win32" ||
          !trustedRemote(event) ||
          !remote ||
          settingUpWarp
        )
          return "unavailable";
        const install = action === "install";
        if (!install && (action !== "enroll" || !validTeam(team)))
          return "unavailable";
        settingUpWarp = true;
        try {
          const answer = await dialog.showMessageBox(remote, {
            type: "question",
            title: "Cloudflare One",
            message: install
              ? t("Download and open the Cloudflare One installer on this PC?")
              : t("Sign in to Cloudflare One for {0}?", team),
            detail: install
              ? t(
                  "StreamerAI will download 69 MB from Cloudflare and verify the installer. Review the Windows setup prompt to continue.",
                )
              : t(
                  "Only continue if you recognize this organization. It can manage network traffic on this device. Complete sign-in in your browser.",
                ),
            buttons: [
              t("Cancel"),
              install ? t("Open installer") : t("Start sign-in"),
            ],
            defaultId: 0,
            cancelId: 0,
          });
          if (answer.response !== 1 || !trustedRemote(event))
            return "cancelled";
          if (install) {
            const file = await downloadWarp(
              app.getPath("temp"),
              net.fetch as typeof fetch,
            );
            if (!trustedRemote(event)) return "cancelled";
            if (await shell.openPath(file)) return "failed";
          } else await enrollWarp(team as string);
          return "started";
        } catch {
          return "failed";
        } finally {
          settingUpWarp = false;
        }
      },
    );
    ipcMain.handle("device:location", async (event) => {
      const selectedUrl = state.selected?.url;
      const contents = remote?.webContents;
      if (
        process.platform !== "win32" ||
        !selectedUrl ||
        !contents ||
        event.sender !== contents ||
        !event.senderFrame ||
        event.senderFrame.parent !== null ||
        !isServerNavigation(event.senderFrame.url, selectedUrl)
      )
        return { error: t("Location access is unavailable.") };
      if (locationPending)
        return { error: t("A location request is already in progress.") };
      locationPending = true;
      try {
        const { serverId, householdId } = state.selected!;
        const grant = { url: selectedUrl, serverId, householdId };
        const valid = () =>
          !!savedGrantFor(grant, state.selected) &&
          remote?.webContents === contents &&
          !contents.isDestroyed() &&
          isServerNavigation(contents.getURL(), selectedUrl);
        const cancelled = { error: t("Location access was cancelled.") };
        const remembered = !!savedGrantFor(state.location, state.selected);
        if (!remembered) {
          const answer = await dialog.showMessageBox(remote!, {
            type: "question",
            title: t("Device location"),
            message: t(
              "Allow StreamerAI to use this device's approximate location?",
            ),
            detail: t(
              "The location is used for local weather and appearance settings.",
            ),
            buttons: [t("Allow"), t("Cancel")],
            checkboxLabel: t("Remember for this server on this device"),
            checkboxChecked: true,
            defaultId: 0,
            cancelId: 1,
          });

          if (answer.response !== 0 || !valid()) return cancelled;
          if (answer.checkboxChecked) await setGrant("location", grant);
        }
        if (!valid()) return cancelled;
        const location = await windowsLocation();
        if (
          !valid() ||
          (remembered && !savedGrantFor(state.location, state.selected))
        )
          return cancelled;
        return location;
      } catch (error) {
        return {
          error:
            error instanceof Error
              ? error.message
              : t("Location is unavailable."),
        };
      } finally {
        locationPending = false;
      }
    });
    remoteSession.setPermissionRequestHandler(
      (contents, permission, callback, details) => {
        if (permission === "fullscreen") {
          callback(
            !!state.selected &&
              isServerNavigation(details.requestingUrl, state.selected.url),
          );
          return;
        }
        if (
          permission !== "media" ||
          !state.selected ||
          contents !== remote?.webContents ||
          !details.isMainFrame ||
          !isServerMicrophoneRequest(
            details.requestingUrl,
            state.selected.url,
            "mediaTypes" in details ? (details.mediaTypes ?? []) : [],
          )
        ) {
          callback(false);
          return;
        }
        const { url, serverId, householdId } = state.selected;
        const grant = { url, serverId, householdId };
        const stillValid = () =>
          !!savedGrantFor(grant, state.selected) &&
          contents === remote?.webContents &&
          !contents.isDestroyed() &&
          isServerNavigation(contents.getURL(), url);
        if (savedGrantFor(state.microphone, state.selected)) {
          callback(stillValid());
          return;
        }
        void dialog
          .showMessageBox(remote!, {
            type: "question",
            title: t("Voice search"),
            message: t("Allow microphone access for voice search?"),
            detail: t(
              "Audio is sent only to your selected home server for local transcription.",
            ),
            buttons: [t("Allow microphone"), t("Cancel")],
            checkboxLabel: t("Remember for this server on this device"),
            checkboxChecked: true,
            defaultId: 0,
            cancelId: 1,
          })
          .then(
            async (result) => {
              if (result.response !== 0 || !stillValid())
                return callback(false);
              if (result.checkboxChecked) await setGrant("microphone", grant);
              callback(stillValid());
            },
            () => callback(false),
          );
      },
    );
    remoteSession.setPermissionCheckHandler(
      (contents, permission, origin, details) =>
        !!state.selected &&
        contents === remote?.webContents &&
        isServerNavigation(origin, state.selected.url) &&
        (permission === "fullscreen" ||
          (permission === "media" &&
            details.mediaType === "audio" &&
            !!savedGrantFor(state.microphone, state.selected))),
    );
    remoteSession.webRequest.onBeforeSendHeaders((details, callback) => {
      if (
        (state.selected &&
          isServerNavigation(details.url, state.selected.url)) ||
        (pendingServer &&
          details.webContentsId === pendingServer.id &&
          isServerNavigation(details.url, pendingServer.url))
      )
        details.requestHeaders["X-Streamer-Client-Id"] = state.clientId;
      callback({ requestHeaders: details.requestHeaders });
    });
    ipcMain.handle("client:quit", (event) => {
      trusted(event);
      app.quit();
    });
    ipcMain.handle("client:state", (event) => {
      trusted(event);
      return state;
    });
    ipcMain.handle("client:warp-answer", (event, answer) => {
      trusted(event);
      warpPanel?.respond(answer);
    });
    ipcMain.handle(
      "client:warp-configure",
      async (event, config: WarpConfiguration) => {
        trusted(event);
        if (connecting || settingUpWarp || recovery)
          throw Error(t("A server change is already in progress."));
        connecting = updateState(configureWarp(state, config));
        try {
          await connecting;
          if (remote) watchTunnel(remote);
        } finally {
          connecting = null;
        }
      },
    );
    ipcMain.handle("client:discover", async (event) => {
      trusted(event);
      scanning ??= findServers();
      try {
        return await scanning;
      } finally {
        scanning = null;
      }
    });
    ipcMain.handle("client:connect", async (event, input: unknown) => {
      trusted(event);
      if (!input || typeof input !== "object")
        throw new Error(t("Invalid server choice."));
      const candidate = input as {
        address?: unknown;
        expectedServerId?: unknown;
      };
      if (
        typeof candidate.address !== "string" ||
        (candidate.expectedServerId !== undefined &&
          typeof candidate.expectedServerId !== "string")
      )
        throw new Error(t("Invalid server address."));
      await connectChoice(candidate.address, candidate.expectedServerId);
    });
    ipcMain.handle("client:recovery", async (event, action: unknown) => {
      trusted(event);
      if (action === "retry") await retryConnection();
      if (action === "choose") {
        stopRecovery();
        await connecting?.catch(() => undefined);
      }
    });
    ipcMain.handle("client:forget", async (event) => {
      trusted(event);
      if (connecting)
        throw new Error(t("A server change is already in progress."));
      connecting = (async () => {
        if (state.selected?.url === LOCAL_SERVER) {
          cliConnection?.close();
          await CliConnection.forget();
        }
        if (state.selected)
          await remoteSession.clearStorageData({ origin: state.selected.url });
        const nextState = { clientId: state.clientId, selected: null };
        await updateState(nextState);
        const previous = remote;
        remote = null;
        previous?.destroy();
      })();
      try {
        await connecting;
      } finally {
        connecting = null;
      }
    });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: "StreamerAI",
          submenu: [
            {
              label: t("Choose home server…"),
              accelerator: "CmdOrCtrl+,",
              click: showChooser,
            },
            {
              id: "reset-microphone",
              label: t("Reset microphone permission"),
              enabled: !!state.microphone,
              click: () => void setGrant("microphone", undefined),
            },
            {
              id: "reset-location",
              visible: process.platform === "win32",
              label: t("Reset location permission"),
              enabled: !!state.location,
              click: () => void setGrant("location", undefined),
            },
            {
              label: t("Reload"),
              accelerator: "CmdOrCtrl+R",
              click: () => remote?.reload(),
            },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        { role: "editMenu" },
        { role: "viewMenu" },
      ]),
    );
    if (smokeUrl) {
      console.log("Starting native smoke test");
      showChooser();
      const shellWindow = chooser as BrowserWindow | null;
      if (!shellWindow) throw new Error("Missing chooser window");
      await new Promise<void>((resolve) =>
        shellWindow.webContents.once("did-finish-load", () => resolve()),
      );
      console.log("Native chooser loaded");
      const powerVisible = await shellWindow.webContents.executeJavaScript(
        '!!document.querySelector("#quit[aria-label] svg[data-icon=power]")?.getBoundingClientRect().width',
      );
      if (!powerVisible) throw new Error("Missing chooser power button");
      const local = await shellWindow.webContents.executeJavaScript(
        "({node:typeof process, bridge:typeof window.streamerClient, desktop:typeof window.streamerDesktop})",
      );
      const panel = new WarpPanel(
        "https://cinema.example",
        "cinema",
        true,
        publishWarp,
        true,
      );
      warpPanel = panel;
      const answer = panel.ask(
        t("Connect your private network"),
        t("WARP is off."),
        [t("Cancel"), t("Check server"), t("Connect WARP")],
        { phase: "connect" },
      );
      const visible = await shellWindow.webContents
        .executeJavaScript(`(async () => {
        const view = document.getElementById("warp");
        for (let i = 0; i < 50 && view.hidden; i++)
          await new Promise(resolve => setTimeout(resolve, 40));
        const button = view.querySelector(".primary");
        if (view.hidden || !document.getElementById("server-chooser").hidden ||
          button?.textContent !== ${JSON.stringify(t("Connect WARP"))} || !view.querySelector("[aria-current]")?.textContent.includes(${JSON.stringify(t("Connect WARP"))})) return false;
        document.getElementById("warp-auto").click();
        button.click();
        return true;
      })()`);
      if (!visible || (await answer) !== 2 || panel.autoConnect)
        throw Error("Local WARP panel failed");
      const refreshing = await shellWindow.webContents
        .executeJavaScript(`(async () => {
        const button = document.querySelector("#warp-actions .primary");
        const cancel = document.getElementById("warp-cancel");
        for (let i = 0; i < 50 && !button.disabled; i++)
          await new Promise(resolve => setTimeout(resolve, 40));
        return button.disabled && !cancel.disabled && cancel.textContent === ${JSON.stringify(t("Back to player"))};
      })()`);
      if (!refreshing) throw Error("WARP check left obsolete actions enabled");
      warpPanel = undefined;
      publishWarp();
      await connect(smokeUrl, "smoke-server");
      console.log("Native server loaded");
      const remoteWindow = remote as BrowserWindow | null;
      if (!remoteWindow) throw new Error("Missing server window");
      const ownerPost = await remoteSession.fetch(
        smokeUrl + "/smoke-local-post",
        {
          method: "POST",
          credentials: "include",
          redirect: "error",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            "X-Streamer-Desktop": "cli",
          },
          body: "{}",
        },
      );
      if (!ownerPost.ok)
        throw Error("Native session could not use the paired owner cookie.");
      const remoteState = await remoteWindow.webContents.executeJavaScript(
        "({node:typeof process, bridge:typeof window.streamerClient, desktop:typeof window.streamerDesktop, cli:typeof window.streamerDesktop?.cli, location:typeof window.streamerDeviceLocation, title:document.title})",
      );
      if (
        local.node !== "undefined" ||
        local.bridge !== "object" ||
        remoteState.node !== "undefined" ||
        local.desktop !== "undefined" ||
        remoteState.bridge !== "undefined" ||
        remoteState.desktop !== "object" ||
        remoteState.cli !== "undefined" ||
        remoteState.location !==
          (process.platform === "win32" ? "object" : "undefined")
      )
        throw new Error("Client trust boundary failed");
      const broken = process.env.STREAMERAI_CLIENT_SMOKE_BROKEN_URL;
      if (!broken) throw new Error("Missing failing server fixture.");
      const failure = await connect(broken, "broken-server").then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );
      if (
        !failure.includes("HTTP 503") ||
        remote !== remoteWindow ||
        state.selected?.url !== smokeUrl ||
        (await loadClientState(settingsFile)).selected?.url !== smokeUrl
      )
        throw new Error("A failing server switch changed the selected server.");
      await net.fetch(`${smokeUrl}/simulate-outage`);
      console.log("Simulating tunnel outage");
      await remoteWindow.loadURL(smokeUrl).catch(() => undefined);
      const waitFor = async (condition: () => boolean, message: string) => {
        const deadline = Date.now() + 10_000;
        while (!condition()) {
          if (Date.now() >= deadline) throw new Error(message);
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      };
      await waitFor(
        () =>
          recovery?.status.state === "waiting" && recovery.status.attempt > 0,
        "Missing retry after HTTP 530 on the selected server.",
      );
      const reconnectTitle = await shellWindow.webContents.executeJavaScript(
        "document.getElementById('recovery-title').textContent",
      );
      if (reconnectTitle !== t("Reconnecting to your home server"))
        throw new Error(
          "The chooser did not show the connection recovery status.",
        );
      await net.fetch(`${smokeUrl}/restore-connection`);
      console.log("Restoring tunnel fixture");
      await waitFor(
        () => remote !== null && recovery === null,
        "The selected server did not reconnect automatically.",
      );
      const reconnected = remote as BrowserWindow | null;
      if (
        !reconnected ||
        reconnected === remoteWindow ||
        state.selected?.url !== smokeUrl
      )
        throw new Error("Recovery lost the selected server.");
      // Smoke windows are hidden, so exercise the same shutdown overlay
      // directly before the real quit request.
      for (const win of [shellWindow, reconnected]) {
        win.webContents.send("client:shutdown", shutdownDuration);
        const overlay = await win.webContents.executeJavaScript(`(async () => {
          if (!document.querySelector("dialog[open]")) await new Promise(resolve => {
            const observer = new MutationObserver(() => {
              if (!document.querySelector("dialog[open]")) return;
              observer.disconnect();
              resolve();
            });
            observer.observe(document.body, { childList: true });
            setTimeout(resolve, 1500);
          });
          const dialog = document.querySelector("dialog[open]");
          return dialog && {color:getComputedStyle(dialog).backgroundColor, icon:!!dialog.querySelector("svg path"), reduced:matchMedia("(prefers-reduced-motion: reduce)").matches};
        })()`);
        if (
          overlay?.color !== "rgb(0, 0, 0)" ||
          (!overlay.icon && !overlay.reduced)
        )
          throw new Error(
            "Missing shutdown overlay on " +
              (win === shellWindow ? "chooser" : "player") +
              ": " +
              JSON.stringify(overlay),
          );
      }
      console.log(
        "CLIENT_SMOKE " +
          JSON.stringify({
            shell: local,
            remote: remoteState,
            sandbox: REMOTE_WEB_PREFERENCES.sandbox,
            contextIsolation: REMOTE_WEB_PREFERENCES.contextIsolation,
            recoveredFromHttp530: true,
            shutdownOverlay: true,
          }),
      );
      void shellWindow.webContents.executeJavaScript(
        'document.getElementById("quit").click()',
      );
      return;
    }
    if (app.isPackaged && process.platform === "win32") {
      updater = new ClientUpdater({
        currentVersion: app.getVersion(),
        directory: join(app.getPath("userData"), "updates"),
        progress: (fraction) => {
          for (const win of BrowserWindow.getAllWindows())
            win.setProgressBar(fraction);
        },
        fetch: net.fetch as typeof fetch,
        confirm: async (version) =>
          (
            await dialog.showMessageBox({
              type: "info",
              title: t("StreamerAI update"),
              message: t("StreamerAI app {0} is ready.", version),
              detail: t(
                "Restart now to finish updating, or keep watching and it installs when you close the app.",
              ),
              buttons: [t("Restart now"), t("Later")],
              defaultId: 0,
              cancelId: 1,
            })
          ).response === 0,
        quit: () => app.quit(),
      });
      updater.start();
    }
    if (!pendingLink && !state.selected) {
      const found = await findServers().catch(() => []);
      if (!pendingLink && found.length === 1) {
        const only = found[0]!;
        await connect(only.url, only.serverId).catch((reason) =>
          startRecovery(only, connectionError(reason)),
        );
      }
    }
    starting = false;
    if (pendingLink) {
      const link = pendingLink;
      pendingLink = undefined;
      await launch(link);
    } else if (state.selected && !remote && !chooser)
      startRecovery(
        /^https:\/\/localhost:\d+$/.test(state.selected.url)
          ? { ...state.selected, url: LOCAL_SERVER }
          : state.selected,
      );
    else if (!remote && !chooser) showChooser();
  })
  .catch((error: unknown) => {
    starting = false;
    showError(error);
  });
app.on("will-quit", () => {
  cliConnection?.close();
  stopRecovery();
  updater?.stop();
  updater?.installOnQuit();
});
app.on("window-all-closed", () => {
  if (!connecting && process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (starting) return;
  if (remote) {
    remote.show();
    remote.focus();
  } else showChooser();
});
