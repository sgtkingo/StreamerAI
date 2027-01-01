import "./shutdown.js";
import type { ClientBridge } from "./types.js";
import { contextBridge, ipcRenderer } from "electron";
import { installShortcuts } from "./shortcuts.js";

if (process.isMainFrame)
  installShortcuts(
    () => void ipcRenderer.invoke("client:confirm-quit"),
    () => {
      document
        .querySelector<HTMLButtonElement>(
          "#warp:not([hidden]) #warp-cancel, #recovery:not([hidden]) #choose-server",
        )
        ?.click();
    },
  );
const bridge: ClientBridge = Object.freeze({
  language:
    process.argv
      .find((arg) => arg.startsWith("--streamer-lang="))
      ?.split("=")[1] ?? "en",
  quit: () => ipcRenderer.invoke("client:quit"),
  state: () => ipcRenderer.invoke("client:state"),
  onState: (listener: Parameters<ClientBridge["onState"]>[0]) => {
    ipcRenderer.on("client:state", (_event, state) => listener(state));
  },
  discover: () => ipcRenderer.invoke("client:discover"),
  connect: (input: Parameters<ClientBridge["connect"]>[0]) =>
    ipcRenderer.invoke("client:connect", input),
  forget: () => ipcRenderer.invoke("client:forget"),
  onWarp: (listener: Parameters<ClientBridge["onWarp"]>[0]) => {
    ipcRenderer.on("client:warp", (_event, screen) => listener(screen));
  },
  answerWarp: (answer: Parameters<ClientBridge["answerWarp"]>[0]) =>
    ipcRenderer.invoke("client:warp-answer", answer),
  configureWarp: (config: Parameters<ClientBridge["configureWarp"]>[0]) =>
    ipcRenderer.invoke("client:warp-configure", config),
  recovery: (action: Parameters<ClientBridge["recovery"]>[0]) =>
    ipcRenderer.invoke("client:recovery", action),
  onRecovery: (listener: Parameters<ClientBridge["onRecovery"]>[0]) => {
    ipcRenderer.on("client:recovery", (_event, status) => listener(status));
  },
});
contextBridge.exposeInMainWorld("streamerClient", bridge);
