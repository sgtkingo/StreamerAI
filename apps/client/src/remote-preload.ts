import { contextBridge, ipcRenderer } from "electron";

if (process.isMainFrame)
  contextBridge.exposeInMainWorld(
    "streamerDesktop",
    Object.freeze({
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
