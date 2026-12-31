import { contextBridge, ipcRenderer } from "electron";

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
      ...(location.origin === "https://localhost:8443"
        ? {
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
