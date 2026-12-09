# Desktop video call with Electron

A desktop app for Windows, macOS and Linux that joins a video call: type a name, a room and the team's passcode, and you are in the room with your camera and microphone. **Share screen** opens the app's own picker with the screens and windows of your computer, and **Diagnostics** shows the round trip, packet loss and bitrates for support requests. The page in the window runs [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), the same Web SDK as a browser; the main process decides what the page may use and answers its screen requests; a small token server in [`server/`](server/) signs the tokens, so the app never holds the API key secret.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Each participant counts, so larger calls use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=electron%2Fserver&project-name=electron-token-server&repository-name=electron-token-server&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app runs on your computer with `npm start`, and you package it yourself (see [Package it](#package-it)). [`server/railway.json`](server/railway.json) deploys the token server to Railway instead.

| File | What it does |
| --- | --- |
| [`main.mjs`](main.mjs) | The main process: the window, the `app://` protocol, the permission checks, the screen picker's handler, tokens from the token server, and leaving the call when the window closes |
| [`preload.cjs`](preload.cjs) | The only bridge to the page: `contextBridge` exposes a few functions as `window.desktop` |
| [`renderer/index.html`](renderer/index.html), [`renderer/app.js`](renderer/app.js) | The call page: join, tiles, mute, camera, screen share with the picker, device menus, diagnostics, leave |
| [`renderer/stats.js`](renderer/stats.js) | The diagnostics text from `room.getStats()` |
| [`lib/security.mjs`](lib/security.mjs), [`lib/token-client.mjs`](lib/token-client.mjs) | The rules of the main process (which page may use what, which files are served) and the call to the token server, kept apart from Electron for the tests |
| [`server/lib/token.mjs`](server/lib/token.mjs) | The token endpoint: checks the passcode and signs the token with `@purpleume/server` |
| [`server/api/token.mjs`](server/api/token.mjs), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The token server's container and Railway settings, and the checks of both packages |

## Run it

You need Node.js 22.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/electron/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `server/.env` as `PURPLEUME_API_SECRET`, choose a `CALL_PASSCODE` of 12 or more characters, then run `npm run dev`. It listens on http://127.0.0.1:3001.
3. In another terminal, start the app:

   ```sh
   cd purpleume-examples/electron
   npm install
   npm start
   ```

   The first `npm start` downloads Electron. To use a token server that is deployed, start the app with `TOKEN_SERVER_URL=https://<your token server>`.
4. Type a name, keep the room `team`, type the passcode and press **Join**. Start a second copy of the app (another `npm start`), or a second computer, and join the same room.
5. Press **Share screen** in one of them, pick a screen or a window, and the other shows it above the cameras.

Use headphones or mute the speakers, or the two copies will feed back.

### The token server on Vercel or Railway

The Vercel button above creates a project from `electron/server` and asks for the two values; the function answers `POST https://<project>.vercel.app/api/token`. On Railway, create a service from this repository with the root directory `electron/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The token stays outside the app.** The page asks `window.desktop.token({ room, name, passcode })`; the main process posts it to `<TOKEN_SERVER_URL>/api/token` with the passcode as a Bearer token. The server checks the passcode in constant time and signs a token locally with `new AccessToken({ apiSecret }).mint()`: camera, microphone and screen in `sources`, `message: false`, valid for ten minutes. The first answer carries a new identity (`desk-<random>`); the main process sends it back on the next requests, so when the SDK reconnects with `getToken` it stays the same participant.
2. **The page is a web page.** It is served from `app://bundle/`, a secure scheme registered by the main process, which serves only `renderer/` and the SDK's `dist/` folder. The page imports the SDK's ES module directly, calls `Room.connect(token, { getToken })`, publishes the camera and microphone, and attaches each subscribed track to a tile or to a hidden audio element.
3. **What the page may use.** The window has `contextIsolation`, `sandbox` and no `nodeIntegration`; [`preload.cjs`](preload.cjs) exposes a handful of functions with `contextBridge`, and the main process answers only calls from `app://bundle/`. `session.setPermissionRequestHandler` and `setPermissionCheckHandler` allow camera, microphone and screen capture for the app's pages and nothing else. The page cannot navigate to other sites or open windows, and its Content Security Policy loads only its own files.
4. **The screen picker.** In Electron, `getDisplayMedia` (which the SDK's `publishScreen` uses) does nothing until the main process answers it. `session.setDisplayMediaRequestHandler` lists the screens and windows with `desktopCapturer.getSources`, sends them with thumbnails to the page, which shows its own dialog, and answers with the source the person picked. **Cancel** answers with no source, so `publishScreen` rejects and nothing is shared. Screen share audio is not sent by the SDK, so the picker offers none.
5. **Devices.** The menus list cameras and microphones with `enumerateDevices`, and the `devicesChanged` event fills them again when a headset or a USB camera is plugged in or removed. Choosing another device unpublishes the track and publishes it again from the new one.
6. **Diagnostics.** Every two seconds while the panel is open, `room.getStats()` gives the round trip, packet loss, bitrates and connection type, with `room.region` and `room.connectionInfo.via`.
7. **Leaving.** Closing the window during a call does not close it at once: the main process asks the page to call `room.disconnect()` and closes the window when it answers (or after 1.5 seconds), so the others see you leave at once.
8. **macOS.** At start the app asks for the camera and microphone with `systemPreferences.askForMediaAccess`. Before a share, it checks the Screen Recording permission with `getMediaAccessStatus('screen')` and says where to allow it when it is denied.

## Package it

Package the app with [Electron Forge](https://www.electronforge.io/) or electron-builder. On macOS, add `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` to the app's `Info.plist` (Forge: `packagerConfig.extendInfo`), sign and notarize the build, and grant the camera and microphone entitlements when the app is sandboxed. Sign the Windows build too, or SmartScreen warns your users. Ship updates with your update server or Electron's `autoUpdater`.

## Before you go live

- **Your sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app. Sign the person in to your backend instead (for example in a browser window, returning to the app with a session), and check in [`server/lib/token.mjs`](server/lib/token.mjs) who may join which room.
- **The token server's address.** Replace the `TOKEN_SERVER_URL` default in [`main.mjs`](main.mjs) with your server's `https://` address in the build you ship.
- **No secret in the app.** A desktop binary can be unpacked. Keep `PURPLEUME_API_SECRET` on the token server, even for internal tools.
- **Keep Electron current.** Each major version brings a newer Chromium with WebRTC fixes. Test calls and screen sharing on Windows, macOS and Linux before each release.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `fetch failed` | The token server is not running, or `TOKEN_SERVER_URL` points to the wrong address |
| `wrong passcode` | Type the value of `CALL_PASSCODE` |
| `the token server has no API key` or `has no passcode` | Put both values in `server/.env` (or the host's variables) and restart the token server |
| `room: letters, digits, - and _, up to 64` | Use only those characters in the room name |
| The picker shows no windows on macOS | Allow the app in System Settings > Privacy & Security > Screen Recording, then restart it |
| `device_permission_denied` | Allow the camera and microphone for the app in the system's privacy settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
cd server && npm test
```

The first runs the tests of the main process's rules (camera, microphone and screen capture only for the app's pages; which files the `app://` protocol serves; the window's settings), of the picker's list, of the call to the token server, and of the diagnostics text. The second runs the tests of the token endpoint: the passcode, the room, name and identity, the grants and lifetime, and the missing settings. No request goes to purpleUMe, and Electron is not started.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
