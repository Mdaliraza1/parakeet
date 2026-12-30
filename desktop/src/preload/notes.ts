import { contextBridge, ipcRenderer } from "electron";
import type { NotesApi } from "../shared/types";

const api: NotesApi = {
  load: () => ipcRenderer.invoke("notes:load"),
  save: (notes) => ipcRenderer.invoke("notes:save", notes),
  setPrivacyMode: (on) => ipcRenderer.send("notes:privacy", on),
  onPrivacyMode: (listener) => {
    const handler = (_event: unknown, on: boolean) => listener(on);
    ipcRenderer.on("notes:privacy", handler);
    return () => ipcRenderer.off("notes:privacy", handler);
  },
};
contextBridge.exposeInMainWorld("privateNotes", api);
