import { t, language, setLanguage } from "./i18n.js";
import type { ServerAnnouncement } from "@streamer-ai/discovery";
import type { ClientState, WarpScreen } from "./types.js";
setLanguage([window.streamerClient.language]);
document.documentElement.lang = language();

// Translate the static chooser before attaching handlers or inserting any
// server-provided names, addresses or other user data.
const texts = document.createTreeWalker(document, NodeFilter.SHOW_TEXT);
for (let node = texts.nextNode(); node; node = texts.nextNode()) {
  const text = node.nodeValue?.trim().replace(/\s+/g, " ");
  if (text)
    node.nodeValue = node.nodeValue!.replace(node.nodeValue!.trim(), () =>
      t(text),
    );
}
document
  .querySelectorAll("[aria-label]")
  .forEach((node) =>
    node.setAttribute("aria-label", t(node.getAttribute("aria-label")!)),
  );
const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const icons = {
  power: "M12 2v10M6.3 5.5a9 9 0 1 0 11.4 0",
  checking: "M21.5 12a9.5 9.5 0 1 1-9.5-9.5",
  waiting:
    "m2 2 20 20M2 8q1.6-1.4 3.6-2.2M10 4.5Q16 3.6 22 8M5 12a11 11 0 0 1 4.6-2.5m5-.2q2.6.7 4.4 2.7M8.5 16a5 5 0 0 1 6.6-.4M12 20h.01",
  access: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3",
  blocked: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 7v6m0 4h.01",
  retry:
    "M20 11a8 8 0 0 0-14.3-4.9M4 13a8 8 0 0 0 14.3 4.9M5 3v4h4m10 14v-4h-4",
  check: "m5 12 4 4L19 6",
};

function icon(name: keyof typeof icons) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.dataset.icon = name;
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", icons[name]);
  svg.append(path);
  return svg;
}

const quit = element<HTMLButtonElement>("quit");
quit.append(icon("power"));
quit.title = t("Quit StreamerAI");
quit.onclick = () => void window.streamerClient.quit();

let selected: ServerAnnouncement | null = null;
let lastChoice: { address: string; expectedServerId?: string } | undefined;
let connecting = false;
const error = (reason: unknown) => {
  element("connection-notice").hidden = false;
  element("notice-title").replaceChildren(
    icon("blocked"),
    t("Could not connect"),
  );
  element("retry-choice").hidden = !lastChoice;
  const edit = element("edit-choice");
  edit.hidden = !lastChoice;
  edit.textContent = /^\d{6}$/.test(lastChoice?.address ?? "")
    ? t("Edit code")
    : t("Edit address");
  element("notice-detail").textContent =
    reason instanceof Error
      ? t(
          reason.message.replace(
            /^Error invoking remote method '[^']+': (?:[\w.]+Error: |Error: )?/,
            "",
          ),
        )
      : t("The server could not be opened.");
  element("connection-notice").scrollIntoView({ block: "nearest" });
  if (lastChoice) element("retry-choice").focus();
};
const useWarp = element<HTMLInputElement>("use-warp");
const team = element<HTMLInputElement>("team");
const autoConnect = element<HTMLInputElement>("auto-connect");
const settings = element<HTMLDetailsElement>("connection-settings");
function updateSettings() {
  element("team-settings").hidden = !useWarp.checked;
  autoConnect.disabled = !team.value.trim();
}
useWarp.onchange = updateSettings;
team.oninput = updateSettings;
element("mode-form").onsubmit = async (event) => {
  event.preventDefault();
  if (!selected || connecting) return;
  const { url, serverId } = selected;
  try {
    await window.streamerClient.configureWarp({
      url,
      serverId,
      team: useWarp.checked ? team.value.trim().toLowerCase() : null,
      autoConnect: autoConnect.checked && !autoConnect.disabled,
    });
    settings.open = false;
    showState(await window.streamerClient.state());
    if (selected?.url === url && selected.serverId === serverId)
      await connect(url, serverId);
  } catch (reason) {
    error(reason);
  }
};
function showState(state: ClientState) {
  if (
    state.selected?.url !== selected?.url ||
    state.selected?.serverId !== selected?.serverId
  )
    settings.open = false;
  selected = state.selected;
  element("selected-mode").textContent = state.warp ? "WARP" : t("Direct");
  settings.hidden = !selected?.url.startsWith("https://");
  if (!settings.open) {
    useWarp.checked = !!state.warp;
    team.value = state.warp?.team ?? "";
    autoConnect.checked = state.warp?.autoConnect ?? true;
    updateSettings();
  }
  element("client-id").textContent = t("This client: {0}", state.clientId);
  element("selected").hidden = !selected;
  element("selected-name").textContent = selected
    ? `${selected.name} — ${selected.url}`
    : "";
}
async function connect(address: string, expectedServerId?: string) {
  if (connecting) return;
  connecting = true;
  lastChoice = { address, expectedServerId };
  element("connection-notice").hidden = false;
  element("retry-choice").hidden = true;
  element("edit-choice").hidden = true;
  element("notice-title").replaceChildren(
    icon("checking"),
    t("Connecting to your home server…"),
  );
  element("notice-detail").textContent = t(
    "Checking the server address and identity.",
  );
  element<HTMLButtonElement>("connect").disabled = true;
  element<HTMLButtonElement>("connect-code").disabled = true;
  element("connection-notice").scrollIntoView({ block: "nearest" });
  try {
    await window.streamerClient.connect(lastChoice);
    element("connection-notice").hidden = true;
    showState(await window.streamerClient.state());
  } catch (reason) {
    error(reason);
  } finally {
    connecting = false;
    element<HTMLButtonElement>("connect").disabled = false;
    element<HTMLButtonElement>("connect-code").disabled = false;
  }
}
const recovery = element("recovery");
const warp = element("warp");
const automatic = element<HTMLInputElement>("warp-auto");
const warpTeam = element<HTMLInputElement>("warp-input");
const progress = element<HTMLProgressElement>("warp-progress");
let screen: WarpScreen | null = null;
let recovering = false;
function switchView() {
  warp.hidden = !screen;
  recovery.hidden = !!screen || !recovering;
  element("server-chooser").hidden = !!screen || recovering;
}
function answer(choice?: number) {
  if (!screen) return;
  if (screen.refreshing && choice) return;
  const team = warpTeam.value.trim().toLowerCase();
  if (
    screen.enterTeam &&
    choice === 2 &&
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(team)
  ) {
    warpTeam.setCustomValidity(
      t("Enter the short organization name, for example my-team."),
    );
    warpTeam.reportValidity();
    return;
  }
  void window.streamerClient
    .answerWarp({
      id: screen.id,
      choice,
      autoConnect: automatic.checked,
      team: screen.enterTeam ? team : undefined,
    })
    .catch(error);
}
automatic.onchange = () => answer();
warpTeam.oninput = () => warpTeam.setCustomValidity("");
warpTeam.onkeydown = (event) => {
  if (event.key === "Enter") answer(2);
};
element("warp-cancel").onclick = () => answer(0);
window.streamerClient.onWarp((view) => {
  const previous = screen;
  screen = view;
  switchView();
  if (!view) {
    if (previous) element("connection-notice").hidden = true;
    return;
  }
  progress.hidden = !view.busy;
  if (view.progress === undefined) progress.removeAttribute("value");
  else progress.value = view.progress;
  const title = element("warp-title");
  title.textContent = view.title;
  const actions = element("warp-actions");
  actions.setAttribute("aria-busy", String(!!view.refreshing));
  actions.querySelectorAll("button").forEach((button) => {
    button.disabled = !!view.refreshing;
  });
  if (previous?.id === view.id) return;
  element("warp-cancel").textContent = view.live
    ? t("Back to player")
    : t("Back to servers");
  element("warp-server").textContent = view.server;
  element("warp-entry").hidden = !view.enterTeam;
  if (view.enterTeam) {
    warpTeam.value = "";
    warpTeam.setCustomValidity("");
  }
  element("warp-team-row").hidden = !view.team;
  element("warp-team").textContent = view.team ?? "";
  element("warp-detail").textContent = view.detail;
  element("warp-warning").hidden = !view.warning;
  element("warp-warning").textContent = view.warning ?? "";
  const current = ["install", "signin", "connect", "verify"].indexOf(
    view.phase,
  );
  Array.from(element("warp-steps").children).forEach((item, index) => {
    item.classList.toggle("done", index < current);
    if (index === current) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
    item.firstElementChild!.replaceChildren(
      index < current ? icon("check") : String(index + 1),
    );
  });
  element("warp-auto-row").hidden =
    view.autoConnect === undefined || !!view.busy;
  if (
    !previous ||
    previous.phase !== view.phase ||
    previous.busy ||
    previous.enterTeam
  )
    automatic.checked = !!view.autoConnect;
  if (
    previous?.title === view.title &&
    JSON.stringify(previous.buttons) === JSON.stringify(view.buttons)
  )
    return;
  actions.replaceChildren();
  // Show the action for this step first. Server verification remains
  // available for devices set up outside the client.
  const primary = view.buttons.length > 2 && view.phase !== "verify" ? 2 : 1;
  const order = [
    primary,
    ...view.buttons.map((_, i) => i).filter((i) => i > 0 && i !== primary),
  ];
  for (const index of order) {
    const label = view.buttons[index];
    if (!label) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.disabled = !!view.refreshing;
    button.textContent = label;
    if (index === primary) button.className = "primary";
    button.onclick = () => answer(index);
    actions.append(button);
  }
  if (view.enterTeam) warpTeam.focus();
  else if (!previous || previous.phase !== view.phase) title.focus();
});
const retryNow = element<HTMLButtonElement>("retry-now");
const chooseServer = element<HTMLButtonElement>("choose-server");
let discoveryStarted = false;
let receivedRecovery = false;
window.streamerClient.onRecovery((status) => {
  if (!receivedRecovery && !status) void discover();
  receivedRecovery = true;
  const opening = recovery.hidden && !!status;
  recovering = !!status;
  switchView();
  if (!status) return;
  element("recovery-title").replaceChildren(
    icon(status.state),
    status.state === "access"
      ? t("Remote access needs attention")
      : status.state === "blocked"
        ? t("Could not verify the server")
        : t("Reconnecting to your home server"),
  );
  element("recovery-server").textContent = status.server;
  element("recovery-detail").textContent =
    status.state === "access"
      ? t("Check your access to this server. StreamerAI will keep checking.")
      : status.state === "blocked"
        ? (status.detail ?? t("Verify the saved server address."))
        : status.state === "checking"
          ? t("Checking the server (attempt {0})…", status.attempt)
          : status.detail
            ? t("{0} StreamerAI will try again automatically.", status.detail)
            : t(
                "StreamerAI will try again automatically. Check your network or VPN connection if the interruption continues.",
              );
  retryNow.disabled = status.state === "checking";
  retryNow.replaceChildren(
    icon("retry"),
    retryNow.disabled ? t("Checking…") : t("Retry now"),
  );
  if (opening && !screen) (retryNow.disabled ? chooseServer : retryNow).focus();
});
retryNow.addEventListener(
  "click",
  () => void window.streamerClient.recovery("retry").catch(error),
);
chooseServer.addEventListener("click", () => {
  void window.streamerClient
    .recovery("choose")
    .then(() => {
      if (!discoveryStarted) void discover();
      element("server-code").focus();
    })
    .catch(error);
});
element("edit-choice").addEventListener("click", () => {
  const input = element<HTMLInputElement>(
    /^\d{6}$/.test(lastChoice?.address ?? "") ? "server-code" : "address",
  );
  element("connection-notice").hidden = true;
  if (input.id === "address") element<HTMLDetailsElement>("manual").open = true;
  input.value = lastChoice?.address ?? "";
  input.focus();
  input.select();
});
element("retry-choice").addEventListener("click", () => {
  if (lastChoice) void connect(lastChoice.address, lastChoice.expectedServerId);
});
async function discover() {
  discoveryStarted = true;
  element<HTMLButtonElement>("refresh").disabled = true;
  element("discovery-status").textContent = t("Looking for your server…");
  element("servers").replaceChildren();
  try {
    const servers = await window.streamerClient.discover();
    element("discovery-status").textContent = servers.length
      ? t("Choose your home server to connect.")
      : t(
          "No servers found. Check that you’re on the same network and discovery is on.",
        );
    for (const server of servers) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "server";
      const name = document.createElement("strong");
      name.textContent = server.name;
      const address = document.createElement("small");
      address.textContent = server.url;
      button.append(name, address);
      button.addEventListener(
        "click",
        () => void connect(server.url, server.serverId),
      );
      element("servers").append(button);
    }
  } catch {
    element("discovery-status").textContent = t(
      "Discovery is unavailable. Use a server code or enter an address.",
    );
  } finally {
    element<HTMLButtonElement>("refresh").disabled = false;
  }
}
element("refresh").addEventListener("click", () => void discover());
element("manual-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void connect(element<HTMLInputElement>("address").value.trim());
});
const code = element<HTMLInputElement>("server-code");
code.addEventListener("input", () => {
  code.value = code.value.replace(/\D/g, "");
});
code.addEventListener("paste", (event) => {
  const digits = event.clipboardData?.getData("text").replace(/[ -]/g, "");
  if (digits && /^\d{6}$/.test(digits)) {
    event.preventDefault();
    code.value = digits;
  }
});
element("code-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void connect(code.value);
});
element("reconnect").addEventListener("click", () => {
  if (selected) void connect(selected.url, selected.serverId);
});
element("forget").addEventListener("click", () => {
  void window.streamerClient
    .forget()
    .then(() => window.streamerClient.state())
    .then(showState)
    .catch(error);
});
window.streamerClient.onState((state) => {
  settings.open = false;
  showState(state);
});
void window.streamerClient.state().then(showState).catch(error);
window.addEventListener("focus", () => {
  void window.streamerClient.state().then(showState).catch(error);
});
