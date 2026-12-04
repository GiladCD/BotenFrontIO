// The launcher's only way into the main process: a small, fixed API.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("friends", {
  settings: () => ipcRenderer.invoke("settings"),
  hostStart: (port) => ipcRenderer.invoke("host-start", port),
  hostInfo: () => ipcRenderer.invoke("host-info"),
  hostStop: () => ipcRenderer.invoke("host-stop"),
  hostPlay: () => ipcRenderer.invoke("host-play"),
  join: (address) => ipcRenderer.invoke("join", address),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  openLog: () => ipcRenderer.invoke("open-log"),
  onHostStopped: (fn) => ipcRenderer.on("host-stopped", (_e, code) => fn(code)),
});
