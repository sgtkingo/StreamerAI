import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  session,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  discoverServers,
  verifyDiscoveredServer,
} from "@streamer-ai/discovery";
import {
  isSafeExternalUrl,
  isServerNavigation,
  isServerMicrophoneRequest,
  isTrustedShellFrame,
  parseConnectionInput,
  REMOTE_WEB_PREFERENCES,
} from "./security.js";
import { loadClientState, saveClientState } from "./settings.js";
import type { ClientState } from "./types.js";
import { ClientUpdater } from "./updates.js";
import type { ServerAnnouncement } from "@streamer-ai/discovery";
import { windowsLocation } from "./location.js";

/** A server installed on this PC by StreamerAI Setup (local HTTPS gateway). */
const LOCAL_SERVER = "https://localhost:8443";

const directory = __dirname;
const shellUrl = pathToFileURL(join(directory, "renderer.html")).href;
const smokeUrl = !app.isPackaged
  ? process.env.STREAMERAI_CLIENT_SMOKE_URL
  : undefined;
if (smokeUrl && process.env.STREAMERAI_CLIENT_SMOKE_STATE)
  app.setPath("userData", process.env.STREAMERAI_CLIENT_SMOKE_STATE);
let chooser: BrowserWindow | null = null,
  remote: BrowserWindow | null = null;
let state: ClientState;
let settingsFile = "";
let pendingLink = process.argv.find((value) =>
  value.startsWith("streamerai://"),
);
let scanning: Promise<ServerAnnouncement[]> | null = null;
let updater: ClientUpdater | null = null;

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
  if (
    local.status === "fulfilled" &&
    !found.some((item) => item.serverId === local.value.serverId)
  )
    found.unshift(local.value);
  return found;
}
let connecting: Promise<void> | null = null;
app.enableSandbox();
if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", (_event, argv) => {
  const value = argv.find((item) => item.startsWith("streamerai://"));
  if (value) void connect(value).catch(showError);
  else if (remote && !remote.isDestroyed()) {
    remote.show();
    remote.focus();
  } else showChooser();
});
app.on("open-url", (event, value) => {
  event.preventDefault();
  if (!state) pendingLink = value;
  else void connect(value).catch(showError);
});

function showError(error: unknown) {
  if (smokeUrl) {
    console.error(error);
    app.exit(1);
    return;
  }
  void dialog.showMessageBox({
    type: "error",
    title: "StreamerAI connection",
    message:
      error instanceof Error
        ? error.message
        : "The home server could not be opened.",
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
      title: "StreamerAI — Choose home server",
      icon: join(directory, "icon.png"),
      show: !smokeUrl,
      webPreferences: {
        ...REMOTE_WEB_PREFERENCES,
        partition: "client-shell",
        preload: join(directory, "preload.cjs"),
      },
    });
    chooser.webContents.on("will-navigate", (event, target) => {
      if (target !== shellUrl) event.preventDefault();
    });
    chooser.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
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
    throw new Error("This operation is only available in server selection.");
}
function connect(input: string, expected?: string): Promise<void> {
  if (connecting) return connecting;
  connecting = openServer(input, expected).finally(() => {
    connecting = null;
  });
  return connecting;
}
async function openServer(input: string, expected?: string) {
  const parsed = parseConnectionInput(input);
  const announcement = await verifyDiscoveredServer(parsed.url, {
    expectedServerId: expected ?? parsed.expectedServerId,
    fetch: net.fetch as typeof fetch,
  });
  const previousSelection = state.selected;
  state = { ...state, selected: announcement };
  const prior = remote;
  remote = new BrowserWindow({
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
    },
  });
  const current = remote;
  current.webContents.on("will-navigate", (event, target) => {
    if (!isServerNavigation(target, announcement.url)) {
      event.preventDefault();
      if (isSafeExternalUrl(target)) void shell.openExternal(target);
    }
  });
  current.webContents.on("will-redirect", (event, target) => {
    if (!isServerNavigation(target, announcement.url)) event.preventDefault();
  });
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
  let loaded = false;
  current.webContents.on(
    "did-fail-load",
    (_event, code, _description, _url, mainFrame) => {
      if (loaded && mainFrame && code !== -3 && remote === current) {
        remote = null;
        current.destroy();
        showError(
          new Error(
            "The home server is unavailable. Check its address, certificate and network connection.",
          ),
        );
      }
    },
  );
  try {
    await current.loadURL(announcement.url);
    loaded = true;
    await saveClientState(settingsFile, state);
    if (!current.isDestroyed()) {
      if (!smokeUrl) current.show();
      chooser?.hide();
      prior?.destroy();
    }
  } catch (error) {
    state = { ...state, selected: previousSelection };
    if (remote === current)
      remote = prior && !prior.isDestroyed() ? prior : null;
    if (!current.isDestroyed()) current.destroy();
    throw error;
  }
}

app
  .whenReady()
  .then(async () => {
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
    ipcMain.handle("desktop:quit", (event) => {
      if (trustedRemote(event)) app.quit();
    });
    ipcMain.handle("desktop:choose-server", (event) => {
      if (trustedRemote(event)) showChooser();
    });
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
        return { error: "Location access is unavailable." };
      const answer = await dialog.showMessageBox(remote!, {
        type: "question",
        title: "Device location",
        message: "Allow StreamerAI to use this device's approximate location?",
        detail:
          "The location is used for local weather and appearance settings.",
        buttons: ["Allow", "Cancel"],
        defaultId: 0,
        cancelId: 1,
      });
      if (
        answer.response !== 0 ||
        state.selected?.url !== selectedUrl ||
        remote?.webContents !== contents ||
        contents.isDestroyed() ||
        !isServerNavigation(contents.getURL(), selectedUrl)
      )
        return { error: "Location access was cancelled." };
      try {
        const location = await windowsLocation();
        if (
          state.selected?.url !== selectedUrl ||
          remote?.webContents !== contents ||
          contents.isDestroyed() ||
          !isServerNavigation(contents.getURL(), selectedUrl)
        )
          return { error: "Location access was cancelled." };
        return location;
      } catch (error) {
        return {
          error:
            error instanceof Error ? error.message : "Location is unavailable.",
        };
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
        const selectedUrl = state.selected.url;
        void dialog
          .showMessageBox(remote!, {
            type: "question",
            title: "Voice search",
            message: "Allow microphone access for voice search?",
            detail:
              "Audio is sent only to your selected home server for local transcription.",
            buttons: ["Allow microphone", "Cancel"],
            defaultId: 0,
            cancelId: 1,
          })
          .then(
            (result) =>
              callback(
                result.response === 0 &&
                  state.selected?.url === selectedUrl &&
                  contents === remote?.webContents &&
                  !contents.isDestroyed() &&
                  isServerNavigation(contents.getURL(), selectedUrl),
              ),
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
          (permission === "media" && details.mediaType === "audio")),
    );
    remoteSession.webRequest.onBeforeSendHeaders((details, callback) => {
      if (state.selected && isServerNavigation(details.url, state.selected.url))
        details.requestHeaders["X-Streamer-Client-Id"] = state.clientId;
      callback({ requestHeaders: details.requestHeaders });
    });
    ipcMain.handle("client:state", (event) => {
      trusted(event);
      return state;
    });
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
        throw new Error("Invalid server choice.");
      const candidate = input as {
        address?: unknown;
        expectedServerId?: unknown;
      };
      if (
        typeof candidate.address !== "string" ||
        (candidate.expectedServerId !== undefined &&
          typeof candidate.expectedServerId !== "string")
      )
        throw new Error("Invalid server address.");
      await connect(candidate.address, candidate.expectedServerId);
    });
    ipcMain.handle("client:forget", async (event) => {
      trusted(event);
      if (state.selected)
        await remoteSession.clearStorageData({ origin: state.selected.url });
      state = { ...state, selected: null };
      await saveClientState(settingsFile, state);
      const previous = remote;
      remote = null;
      previous?.destroy();
    });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: "StreamerAI",
          submenu: [
            {
              label: "Choose home server…",
              accelerator: "CmdOrCtrl+,",
              click: showChooser,
            },
            {
              label: "Reload",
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
      showChooser();
      const shellWindow = chooser as BrowserWindow | null;
      if (!shellWindow) throw new Error("Missing chooser window");
      await new Promise<void>((resolve) =>
        shellWindow.webContents.once("did-finish-load", () => resolve()),
      );
      const local = await shellWindow.webContents.executeJavaScript(
        "({node:typeof process, bridge:typeof window.streamerClient})",
      );
      await connect(smokeUrl, "smoke-server");
      const remoteWindow = remote as BrowserWindow | null;
      if (!remoteWindow) throw new Error("Missing server window");
      const remoteState = await remoteWindow.webContents.executeJavaScript(
        "({node:typeof process, bridge:typeof window.streamerClient, title:document.title})",
      );
      if (
        local.node !== "undefined" ||
        local.bridge !== "object" ||
        remoteState.node !== "undefined" ||
        remoteState.bridge !== "undefined"
      )
        throw new Error("Client trust boundary failed");
      console.log(
        "CLIENT_SMOKE " +
          JSON.stringify({
            shell: local,
            remote: remoteState,
            sandbox: REMOTE_WEB_PREFERENCES.sandbox,
            contextIsolation: REMOTE_WEB_PREFERENCES.contextIsolation,
          }),
      );
      app.exit(0);
      return;
    }
    if (app.isPackaged && process.platform === "win32") {
      updater = new ClientUpdater({
        currentVersion: app.getVersion(),
        directory: join(app.getPath("userData"), "updates"),
        fetch: net.fetch as typeof fetch,
        confirm: async (version) =>
          (
            await dialog.showMessageBox({
              type: "info",
              title: "StreamerAI update",
              message: `StreamerAI app ${version} is ready.`,
              detail:
                "Restart now to finish updating, or keep watching and it installs when you close the app.",
              buttons: ["Restart now", "Later"],
              defaultId: 0,
              cancelId: 1,
            })
          ).response === 0,
        quit: () => app.quit(),
      });
      updater.start();
    }
    if (pendingLink) {
      const link = pendingLink;
      pendingLink = undefined;
      await connect(link).catch(showError);
    } else if (state.selected)
      await connect(state.selected.url, state.selected.serverId).catch(
        showError,
      );
    else {
      // First start on the server PC: open the local server without a search.
      const found = await findServers().catch(() => []);
      if (found.length === 1 && !state.selected)
        await connect(found[0]!.url, found[0]!.serverId).catch(showError);
      else if (!state.selected) showChooser();
    }
  })
  .catch(showError);
app.on("will-quit", () => {
  updater?.stop();
  updater?.installOnQuit();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("activate", () => {
  if (remote) {
    remote.show();
    remote.focus();
  } else showChooser();
});
