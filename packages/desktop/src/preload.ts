// Only for the app's own setup page. The studio window has no preload.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("agentcut", {
  agents: () => ipcRenderer.invoke("agents"),
  connect: (id: string) => ipcRenderer.invoke("connect", id),
  install: (id: string) => ipcRenderer.invoke("install", id),
  signIn: (id: string) => ipcRenderer.invoke("signIn", id),
  openStudio: () => ipcRenderer.invoke("openStudio"),
});
