import { contextBridge, ipcRenderer } from "electron";
import type { DesktopApi, DesktopState } from "../shared/types";

const api: DesktopApi = {
  state: () => ipcRenderer.invoke("desktop:state"),
  update: async (patch) => {
    // Errors come back as data, because Electron adds its own wording to a rejected call.
    const { state, error } = await ipcRenderer.invoke("desktop:update", patch);
    if (error) throw new Error(error);
    return state;
  },
  window: (action) => ipcRenderer.send("desktop:window", action),
  setListening: (listening) => ipcRenderer.send("desktop:listening", listening),
  onState: (listener) => {
    const handler = (_event: unknown, state: DesktopState) => listener(state);
    ipcRenderer.on("desktop:state", handler);
    return () => ipcRenderer.off("desktop:state", handler);
  },
};
contextBridge.exposeInMainWorld("desktop", api);
