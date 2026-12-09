// The only bridge between the call page and the main process. The page runs
// with context isolation and a sandbox: it gets these functions, not Node.js
// or Electron.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  /** A token for { room, name } from your token server; the passcode only on the first call. */
  token: (request) => ipcRenderer.invoke('call:token', request),
  /** Tells the main process whether the page is in a call, so closing the window leaves it first. */
  setInCall: (inCall) => ipcRenderer.send('call:state', Boolean(inCall)),
  onLeave: (listener) => ipcRenderer.on('call:leave', () => listener()),
  left: () => ipcRenderer.send('call:left'),
  /** The screen picker: the main process sends the sources, the page answers with an id or null. */
  onPicker: (listener) => ipcRenderer.on('picker:show', (_event, sources) => listener(sources)),
  choose: (id) => ipcRenderer.send('picker:choice', typeof id === 'string' ? id : null),
  /** macOS: 'granted', 'denied', 'not-determined' ... for Screen Recording. Elsewhere 'granted'. */
  screenAccess: () => ipcRenderer.invoke('screen:access'),
});
