import type { ServerAnnouncement } from "@streamer-ai/discovery";
import type { ClientState } from "./types.js";
const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;
let selected: ServerAnnouncement | null = null;
let lastChoice: { address: string; expectedServerId?: string } | undefined;
let connecting = false;
const error = (reason: unknown) => {
  element("connection-notice").hidden = false;
  element("notice-title").textContent = "Could not connect";
  element("retry-choice").hidden = !lastChoice;
  const edit = element("edit-choice");
  edit.hidden = !lastChoice;
  edit.textContent = /^\d{6}$/.test(lastChoice?.address ?? "")
    ? "Edit code"
    : "Edit address";
  element("notice-detail").textContent =
    reason instanceof Error
      ? reason.message.replace(
          /^Error invoking remote method '[^']+': (?:[\w.]+Error: |Error: )?/,
          "",
        )
      : "The server could not be opened.";
  element("connection-notice").scrollIntoView({ block: "nearest" });
  if (lastChoice) element("retry-choice").focus();
};
function showState(state: ClientState) {
  selected = state.selected;
  element("client-id").textContent = `This client: ${state.clientId}`;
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
  element("notice-title").textContent = "Connecting to your home server…";
  element("notice-detail").textContent =
    "Checking the server address and identity.";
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
const retryNow = element<HTMLButtonElement>("retry-now");
const chooseServer = element<HTMLButtonElement>("choose-server");
let discoveryStarted = false;
let receivedRecovery = false;
window.streamerClient.onRecovery((status) => {
  if (!receivedRecovery && !status) void discover();
  receivedRecovery = true;
  const opening = recovery.hidden && !!status;
  recovery.hidden = !status;
  element("server-chooser").hidden = !!status;
  if (!status) return;
  element("recovery-title").textContent =
    status.state === "access"
      ? "Remote access needs attention"
      : status.state === "blocked"
        ? "Could not verify the server"
        : "Reconnecting to your home server";
  element("recovery-server").textContent = status.server;
  element("recovery-detail").textContent =
    status.state === "access"
      ? "Check that Cloudflare One Client is connected to your organization. Sign in again if required. StreamerAI will keep checking."
      : status.state === "blocked"
        ? (status.detail ?? "Verify the saved server address.")
        : status.state === "checking"
          ? `Checking the server (attempt ${status.attempt})…`
          : status.detail
            ? `${status.detail} StreamerAI will try again automatically.`
            : "StreamerAI will try again automatically. Check your network or VPN connection if the interruption continues.";
  retryNow.disabled = status.state === "checking";
  retryNow.textContent = retryNow.disabled ? "Checking…" : "Retry now";
  if (opening) (retryNow.disabled ? chooseServer : retryNow).focus();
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
  element("discovery-status").textContent = "Looking for your server…";
  element("servers").replaceChildren();
  try {
    const servers = await window.streamerClient.discover();
    element("discovery-status").textContent = servers.length
      ? "Choose your home server to connect."
      : "No servers found. Check that you’re on the same network and discovery is on.";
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
    element("discovery-status").textContent =
      "Discovery is unavailable. Use a server code or enter an address.";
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
void window.streamerClient.state().then(showState).catch(error);
window.addEventListener("focus", () => {
  void window.streamerClient.state().then(showState).catch(error);
});
