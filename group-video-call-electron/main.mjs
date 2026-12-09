// The main process: the window, meeting links, what the page may use, the
// screen picker and the meeting server. The meeting itself runs in the page
// (renderer/), with the same Web SDK as a browser.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { app, BrowserWindow, desktopCapturer, ipcMain, net, protocol, session, systemPreferences } from 'electron';

import { meetingClient } from './lib/meeting-client.mjs';
import { meetingFromArgs, meetingFromLink, SCHEME } from './lib/links.mjs';
import { APP_HOST, APP_SCHEME, fileFor, isAppUrl, permissionAllowed, sourcesForPicker, webPreferences } from './lib/security.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// Your meeting server (server/ in this folder). Build your release with your
// own https:// address here instead of reading it from the environment.
const MEETING_SERVER_URL = process.env.MEETING_SERVER_URL || 'http://127.0.0.1:3001';
const meetings = meetingClient(MEETING_SERVER_URL);

// A secure, standard scheme for the app's pages: a real origin that the
// permission checks below can recognise, unlike file://.
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win;
let inCall = false;
let closing = false;
// A meeting link the app was started with, until the page asks for it.
let pending = meetingFromArgs(process.argv);

/** Only the app's own page may call the main process. */
const fromApp = (event) => isAppUrl(event.senderFrame?.url ?? '');

// --- meeting links ----------------------------------------------------------

// One app per user: a link clicked while the app runs goes to the running app.
if (!app.requestSingleInstanceLock()) app.quit();

// groupcall:// opens this app. While developing, the system has to start
// Electron with this folder, hence the extra arguments.
if (process.defaultApp) app.setAsDefaultProtocolClient(SCHEME, process.execPath, [resolve(process.argv[1] ?? '.')]);
else app.setAsDefaultProtocolClient(SCHEME);

function openMeeting(id) {
  if (!id) return;
  if (!win) {
    pending = id;
    return;
  }
  if (win.isMinimized()) win.restore();
  win.focus();
  win.webContents.send('meetings:open', id);
}
// Windows and Linux: the link is in the command line of the second start.
app.on('second-instance', (_event, argv) => openMeeting(meetingFromArgs(argv)));
// macOS: the link arrives as an event, also before the app is ready.
app.on('open-url', (event, url) => {
  event.preventDefault();
  openMeeting(meetingFromLink(url));
});

// --- the window ---------------------------------------------------------------

function createWindow() {
  win = new BrowserWindow({ width: 1200, height: 800, title: 'Meetings', webPreferences: webPreferences(join(here, 'preload.cjs')) });
  // No other sites inside the app, and no new windows.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  // Closing the window during a meeting leaves the room first, so the others
  // see you go at once rather than after a timeout.
  win.on('close', (event) => {
    if (!inCall || closing) return;
    event.preventDefault();
    closing = true;
    win.webContents.send('call:leave');
    setTimeout(() => win?.destroy(), 1500);
  });
  win.on('closed', () => {
    win = undefined;
    inCall = false;
    closing = false;
  });
  void win.loadURL(`${APP_SCHEME}://${APP_HOST}/renderer/index.html`);
}

// --- the screen picker --------------------------------------------------------

// getDisplayMedia (and so the SDK's publishScreen) does nothing in Electron
// until the main process answers it. The page draws the picker: send it the
// sources, wait for its choice, and answer with that source.
async function handleDisplayMedia(_request, callback) {
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
    const id = await new Promise((done) => {
      ipcMain.once('picker:choice', (_event, choice) => done(choice));
      win.webContents.send('picker:show', sourcesForPicker(sources));
    });
    const chosen = sources.find((s) => s.id === id);
    // No audio: the SDK does not send screen share audio.
    callback(chosen ? { video: chosen } : {});
  } catch (err) {
    console.error('screen picker:', err);
    callback({});
  }
}

// --- what the page asks -------------------------------------------------------

// The meeting server holds the API key secret; the app holds only tickets,
// in this process, and hands the page nothing but tokens.
ipcMain.handle('meetings:create', (event, passcode) => {
  if (!fromApp(event)) throw new Error('not allowed');
  return meetings.create(String(passcode ?? ''));
});
ipcMain.handle('meetings:join', (event, id, name) => {
  if (!fromApp(event)) throw new Error('not allowed');
  return meetings.join(String(id), String(name ?? ''));
});
ipcMain.handle('meetings:token', (event, id) => {
  if (!fromApp(event)) throw new Error('not allowed');
  return meetings.token(String(id));
});
ipcMain.handle('meetings:pending', (event) => {
  if (!fromApp(event)) return null;
  const id = pending;
  pending = null;
  return id;
});
ipcMain.on('call:state', (event, value) => {
  if (fromApp(event)) inCall = value === true;
});
ipcMain.on('call:left', (event) => {
  if (fromApp(event) && closing) win?.destroy();
});
ipcMain.handle('screen:access', (event) => {
  if (!fromApp(event)) return 'denied';
  return process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted';
});

app.whenReady().then(async () => {
  // app://bundle/<path> serves the pages and the browser SDK, nothing else.
  protocol.handle(APP_SCHEME, (request) => {
    const file = fileFor(app.getAppPath(), request.url);
    return file ? net.fetch(pathToFileURL(file).href) : new Response('not found', { status: 404 });
  });
  // Camera, microphone, screen capture and copying a link, for the app's own pages only.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, done, details) => done(permissionAllowed(permission, details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => permissionAllowed(permission, origin));
  session.defaultSession.setDisplayMediaRequestHandler(handleDisplayMedia);
  // macOS asks once for the camera and the microphone; the packaged app needs
  // NSCameraUsageDescription and NSMicrophoneUsageDescription (see README).
  if (process.platform === 'darwin') {
    await systemPreferences.askForMediaAccess('camera');
    await systemPreferences.askForMediaAccess('microphone');
  }
  createWindow();
  app.on('activate', () => {
    if (!win) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
