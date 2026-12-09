// The main process: the window, what the page may use, the screen picker and
// the token server. The call itself runs in the page (renderer/), with the
// same Web SDK as a browser.
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { app, BrowserWindow, desktopCapturer, ipcMain, net, protocol, session, systemPreferences } from 'electron';

import { APP_HOST, APP_SCHEME, fileFor, isAppUrl, permissionAllowed, sourcesForPicker, webPreferences } from './lib/security.mjs';
import { fetchToken } from './lib/token-client.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// Your token server (server/ in this folder). Build your release with your
// own https:// address here instead of reading it from the environment.
const TOKEN_SERVER_URL = process.env.TOKEN_SERVER_URL || 'http://127.0.0.1:3001';

// A secure, standard scheme for the app's pages: a real origin that the
// permission checks below can recognise, unlike file://.
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let win;
let inCall = false;
let closing = false;
const call = { passcode: '', identity: undefined };

/** Only the app's own page may call the main process. */
const fromApp = (event) => isAppUrl(event.senderFrame?.url ?? '');

function createWindow() {
  win = new BrowserWindow({ width: 1100, height: 760, title: 'purpleUMe desktop call', webPreferences: webPreferences(join(here, 'preload.cjs')) });
  // No other sites inside the app, and no new windows.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });
  // Closing the window during a call leaves the room first, so the others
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

// purpleume:excerpt start
// getDisplayMedia (and so the SDK's publishScreen) does nothing in Electron
// until the main process answers it. The page draws the picker: send it the
// sources, wait for its choice, and answer with that source.
async function handleDisplayMedia(_request, callback) {
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } });
    const id = await new Promise((resolve) => {
      ipcMain.once('picker:choice', (_event, choice) => resolve(choice));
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

// The page asks for a token; the main process asks your token server. The
// API key secret is never in the app: a desktop binary can be unpacked.
ipcMain.handle('call:token', async (event, { room, name, passcode } = {}) => {
  if (!fromApp(event)) throw new Error('not allowed');
  if (typeof passcode === 'string' && passcode) call.passcode = passcode;
  const answer = await fetchToken(TOKEN_SERVER_URL, call.passcode, { room, name }, call.identity);
  call.identity = answer.identity; // the same participant when the SDK asks again
  return answer.token;
});
// purpleume:excerpt end

ipcMain.on('call:state', (event, value) => {
  if (!fromApp(event)) return;
  inCall = value === true;
  if (!inCall) call.identity = undefined;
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
  // Camera, microphone and screen capture for the app's own pages only.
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
