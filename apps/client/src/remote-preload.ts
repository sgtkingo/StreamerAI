import "./shutdown.js";
import { contextBridge, ipcRenderer } from "electron";
import { installShortcuts, navigateBack } from "./shortcuts.js";

if (process.isMainFrame)
  installShortcuts(
    () => void ipcRenderer.invoke("client:confirm-quit"),
    navigateBack,
  );

if (process.isMainFrame)
  contextBridge.exposeInMainWorld(
    "streamerDesktop",
    Object.freeze({
      ...(process.platform === "win32" || process.platform === "linux"
        ? {
            warpStatus: () => ipcRenderer.invoke("desktop:warp-status"),
            warpTeam: () => ipcRenderer.invoke("desktop:warp-team"),
          }
        : {}),
      ...(process.platform === "win32"
        ? {
            warp: (action: string, team?: string) =>
              ipcRenderer.invoke("desktop:warp", action, team),
          }
        : {}),
      ...(process.argv.includes("--streamer-local=" + location.origin)
        ? {
            network: (ports: number[]) =>
              ipcRenderer.invoke("desktop:network", ports),
            cli: (provider: string, action: string) =>
              ipcRenderer.invoke("desktop:cli", provider, action),
          }
        : {}),
      quit: () => ipcRenderer.invoke("desktop:quit"),
      chooseServer: () => ipcRenderer.invoke("desktop:choose-server"),
    }),
  );

if (process.isMainFrame && process.platform === "win32") {
  contextBridge.exposeInMainWorld(
    "streamerDeviceLocation",
    Object.freeze({
      locate: () => ipcRenderer.invoke("device:location"),
    }),
  );
}
