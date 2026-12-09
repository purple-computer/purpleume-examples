# Group video meeting with Electron

The [group-video-call](../group-video-call) meeting app as a desktop app for Windows, macOS and Linux. Someone creates a meeting and sends its `groupcall://` link; clicking the link opens the app on the meeting's lobby, where people pick a camera and microphone and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen or a window from the app's own picker, which takes the large area with the cameras in a strip beside it. The page in the window runs [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), the same Web SDK as a browser; the main process handles meeting links, permissions, the screen picker and the meeting server in [`server/`](server/), which signs the meeting ids and the tokens, so the app never holds the API key secret.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-electron%2Fserver&project-name=group-video-call-electron-server&repository-name=group-video-call-electron-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meetings&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the meeting server only. The app runs on your computer with `npm start`, and you package it yourself (see [Package it](#package-it)). [`server/railway.json`](server/railway.json) deploys the meeting server to Railway instead.

| File | What it does |
| --- | --- |
| [`main.mjs`](main.mjs) | The main process: the window, `groupcall://` links (`second-instance`, `open-url`), the `app://` protocol, the permission checks, the screen picker's handler, the meeting server's calls, and leaving the meeting when the window closes |
| [`preload.cjs`](preload.cjs) | The only bridge to the page: `contextBridge` exposes a few functions as `window.desktop` |
| [`renderer/index.html`](renderer/index.html), [`renderer/app.js`](renderer/app.js) | The page: open or create a meeting, the lobby, the grid with pages, the presenter layout, mute, camera, screen share with the picker, device menus, leave and the active speaker meters |
| [`renderer/layout.js`](renderer/layout.js), [`renderer/speaker.js`](renderer/speaker.js) | Columns and pages of the grid, and the active speaker rules |
| [`lib/links.mjs`](lib/links.mjs), [`lib/meeting-client.mjs`](lib/meeting-client.mjs), [`lib/security.mjs`](lib/security.mjs) | Reading meeting links, the calls to the meeting server with the tickets kept in the main process, and the rules of the main process, kept apart from Electron for the tests |
| [`server/lib/api.mjs`](server/lib/api.mjs), [`server/lib/meetings.mjs`](server/lib/meetings.mjs) | The meeting server: new meetings with the host passcode, a signed ticket for a name, and a token for the ticket's meeting |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handler as Vercel Functions, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The meeting server's container and Railway settings, and the checks of both packages |

## Run it

You need Node.js 22.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the meeting server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-electron/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `server/.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of 12 or more characters, then run `npm run dev`. It listens on http://127.0.0.1:3001.
3. In another terminal, start the app:

   ```sh
   cd purpleume-examples/group-video-call-electron
   npm install
   npm start
   ```

   The first `npm start` downloads Electron. To use a meeting server that is deployed, start the app with `MEETING_SERVER_URL=https://<your server>`.
4. Type the passcode and press **New meeting**, then **Open the meeting**, type a name and press **Join**.
5. Press **Copy** and send the link to someone with the app, or paste it into **Meeting link** on a second computer. Clicking a `groupcall://` link in a browser or a chat app opens the app on that meeting. Talk, and the tile of the person talking gets a green border. Press **Share screen** and pick a screen or a window: the others show it large and the cameras beside it.

Use headphones or mute the speakers when two computers are in the same place.

### The meeting server on Vercel or Railway

The Vercel button above creates a project from `group-video-call-electron/server` and asks for the two values; the functions answer under `https://<project>.vercel.app/api/meetings`. On Railway, create a service from this repository with the root directory `group-video-call-electron/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **Meeting links without a database.** `POST /api/meetings` checks the host passcode and makes a meeting id: ten random characters and a MAC of them, made with a key derived from your API key secret. The link is `groupcall://m/<id>` and the room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link gets no ticket and no token.
2. **Links open the app.** `app.setAsDefaultProtocolClient('groupcall')` registers the scheme. With `requestSingleInstanceLock`, a link clicked while the app runs starts a second copy that hands the link to the first (`second-instance`, with the link in its command line) and quits; on macOS the link arrives as `open-url`. A link the app was started with waits in the main process until the page asks for it.
3. **Who joins.** In the lobby, the person enters a name. The main process posts it to `POST /api/meetings/<id>/join`; the server makes a random identity and signs it, with the meeting id and the name, into a ticket. The main process keeps the ticket in memory: the page never sees it, and nobody can pick someone else's identity.
4. **The token.** `POST /api/meetings/<id>/token` with the ticket as a Bearer token checks the meeting id and that the ticket is for this meeting, then signs a token locally with `new AccessToken({ apiSecret }).mint()`: `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. The page passes `() => desktop.token(id)` as `getToken`, which the SDK calls when a reconnect needs a fresh token.
5. **The page is a web page.** It is served from `app://bundle/`, a secure scheme registered by the main process that serves only `renderer/` and the SDK's `dist/` folder, and imports the SDK's ES module directly. The window has `contextIsolation`, `sandbox` and no `nodeIntegration`; the main process answers only calls from `app://bundle/`, and its permission handlers allow the camera, the microphone, screen capture and copying a link for those pages and nothing else.
6. **The lobby and the grid.** The lobby previews the camera with `getUserMedia` and lists the devices; after `Room.connect`, the chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })`. The page draws everyone, you first, again on each participant and track event: `ceil(sqrt(n))` columns, nine tiles a page, a dot from `connectionQuality` on each tile, and a banner while the SDK reconnects. Cameras use simulcast, so each viewer receives the layer that fits. `devicesChanged` refreshes the device menus when a headset or webcam is plugged in or removed.
7. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`, and [`renderer/speaker.js`](renderer/speaker.js) smooths the levels, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
8. **Screen share and the picker.** In Electron, `getDisplayMedia` (which the SDK's `publishScreen` uses) does nothing until the main process answers it. `session.setDisplayMediaRequestHandler` lists the screens and windows with `desktopCapturer.getSources`, the page shows them with thumbnails in its own dialog, and the main process answers with the source picked; **Cancel** answers with none. While a screen track is in the room, everyone gets the presenter layout, and the button is disabled for the others. The shared screen is sent without its sound.
9. **Leaving.** Closing the window during a meeting asks the page to call `room.disconnect()` first, so the others see you leave at once.

## Package it

Package the app with [Electron Forge](https://www.electronforge.io/) or electron-builder, and declare the `groupcall` scheme in the package so the installed app receives links: `protocols` in Forge's `packagerConfig` (macOS `CFBundleURLTypes`) and the makers' protocol settings for Windows and Linux. On macOS, add `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` to `Info.plist`, sign and notarize the build. Sign the Windows build too. Ship updates with your update server or Electron's `autoUpdater`, so every desktop runs the same call code.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token route.
- **The meeting server's address.** Replace the `MEETING_SERVER_URL` default in [`main.mjs`](main.mjs) with your server's `https://` address in the build you ship.
- **No secret in the app.** A desktop binary can be unpacked. Keep `PURPLEUME_API_SECRET` on the meeting server.
- **Keep Electron current.** Each major version brings a newer Chromium with WebRTC fixes. Test meetings and screen sharing on Windows, macOS and Linux before each release.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `fetch failed` | The meeting server is not running, or `MEETING_SERVER_URL` points to the wrong address |
| `Set PURPLEUME_API_SECRET on the server` or `Set HOST_PASSCODE ...` | Put both values in `server/.env` (or the host's variables) and restart the meeting server |
| `wrong passcode` | Type the value of `HOST_PASSCODE` |
| `That is not a meeting link of this app.` or `no such meeting` | The link is incomplete, or it was made with another API key |
| Clicking a link does not open the app | While developing, start the app once with `npm start` so it registers `groupcall://`; a packaged app needs the scheme in its package (see [Package it](#package-it)) |
| `This meeting is full` | The room is full for your plan. See Room size above |
| The picker shows no windows on macOS | Allow the app in System Settings > Privacy & Security > Screen Recording, then restart it |
| `device_permission_denied` | Allow the camera and microphone for the app in the system's privacy settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
cd server && npm test
```

The first runs the tests of meeting links (from `groupcall://`, from what people paste, from a command line), of the main process's rules (the permissions and the files the `app://` protocol serves; the window's settings), of the calls to the meeting server with the ticket, of the grid's columns and pages, and of the active speaker rules. The second runs the tests of the meeting server: meeting ids (a changed or made-up id names no room), the host passcode, the name, the token's room, identity, lifetime and grants, and no token without a ticket, with a forged ticket or with the ticket of another meeting. No request goes to purpleUMe, and Electron is not started.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
