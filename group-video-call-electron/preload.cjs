// The only bridge between the page and the main process. The page runs with
// context isolation and a sandbox: it gets these functions, not Node.js or
// Electron.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  /** A new meeting with the host passcode: { id, link }. */
  createMeeting: (passcode) => ipcRenderer.invoke('meetings:create', passcode),
  /** Enters a name for a meeting (the main process keeps the server's ticket). */
  joinMeeting: (id, name) => ipcRenderer.invoke('meetings:join', id, name),
  /** A token for a meeting joined above; also what getToken calls on a reconnect. */
  token: (id) => ipcRenderer.invoke('meetings:token', id),
  /** A meeting link the app was opened with, now or later. */
  pendingMeeting: () => ipcRenderer.invoke('meetings:pending'),
  onOpenMeeting: (listener) => ipcRenderer.on('meetings:open', (_event, id) => listener(id)),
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
