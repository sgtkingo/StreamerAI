import { contextBridge, ipcRenderer } from "electron";
import type { ClientBridge } from "./types.js";
const bridge: ClientBridge = Object.freeze({
  state: () => ipcRenderer.invoke("client:state"),
  discover: () => ipcRenderer.invoke("client:discover"),
  connect: (input: Parameters<ClientBridge["connect"]>[0]) =>
    ipcRenderer.invoke("client:connect", input),
  forget: () => ipcRenderer.invoke("client:forget"),
  onWarp: (listener: Parameters<ClientBridge["onWarp"]>[0]) => {
    ipcRenderer.on("client:warp", (_event, screen) => listener(screen));
  },
  answerWarp: (answer: Parameters<ClientBridge["answerWarp"]>[0]) =>
    ipcRenderer.invoke("client:warp-answer", answer),
  configureWarp: (team: string | null, autoConnect: boolean) =>
    ipcRenderer.invoke("client:warp-configure", team, autoConnect),
  recovery: (action: Parameters<ClientBridge["recovery"]>[0]) =>
    ipcRenderer.invoke("client:recovery", action),
  onRecovery: (listener: Parameters<ClientBridge["onRecovery"]>[0]) => {
    ipcRenderer.on("client:recovery", (_event, status) => listener(status));
  },
});
contextBridge.exposeInMainWorld("streamerClient", bridge);
