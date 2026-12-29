// The page of the hand speaks to its host as in WebKit; here is the other end of that.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("webkit", {
  messageHandlers: { hand: { postMessage: (message: object) => ipcRenderer.send("hand", message) } },
});
contextBridge.exposeInMainWorld("paperStrip", true);
