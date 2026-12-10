# Desktop video call with Tauri

A desktop app that joins a video call: type a name, a room and the team's passcode, and you are in the room with your camera and microphone, with **Mute**, **Stop camera**, a camera menu and **Leave**. The page in the window runs [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), the same Web SDK as a browser, in the system WebView: WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux. The Rust side is small: it opens the window with a Content Security Policy, tells the page where the token server is, and makes the page leave the call before the window closes. A small token server in [`server/`](server/) signs the tokens, so the app never holds the API key secret. Unlike Electron, the app ships no browser of its own, so the installer stays small and the WebView comes with the system.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Each participant counts, so larger calls use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=tauri%2Fserver&project-name=tauri-token-server&repository-name=tauri-token-server&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app runs on your computer with `npm run tauri dev`, and `npm run tauri build` makes the installers. [`server/railway.json`](server/railway.json) deploys the token server to Railway instead.

| File | What it does |
| --- | --- |
| [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs) | The Rust side: the commands `token_server`, `set_in_call` and `left`, leaving the call when the window closes, and the check of `TOKEN_SERVER_URL` with its tests |
| [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json), [`src-tauri/capabilities/default.json`](src-tauri/capabilities/default.json) | The window, the Content Security Policy, the bundle, and what the page may call |
| [`src-tauri/Info.plist`](src-tauri/Info.plist), [`src-tauri/Entitlements.plist`](src-tauri/Entitlements.plist) | macOS: the texts of the camera and microphone prompts, and the entitlements of a signed build |
| [`src/main.js`](src/main.js) | The call page: the token request, `Room.connect`, the camera and microphone, tiles, mute, the camera menu, leave |
| [`src/lib/token.js`](src/lib/token.js), [`src/lib/describe.js`](src/lib/describe.js) | The token request, the checks of the join form and the texts of errors, kept apart from Tauri for the tests |
| [`index.html`](index.html), [`src/style.css`](src/style.css), [`vite.config.js`](vite.config.js) | The page and its build (`tauri dev` uses the Vite server on port 1420) |
| [`server/lib/token.mjs`](server/lib/token.mjs) | The token endpoint: checks the passcode, allows the app's page (CORS) and signs the token with `@purpleume/server` |
| [`server/api/token.mjs`](server/api/token.mjs), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The token server's container and Railway settings, and the checks of the page, the Rust side and the server |

## Run it

You need Node.js 22 or later, Rust (from [rustup](https://rustup.rs/)), [the system packages Tauri needs](https://v2.tauri.app/start/prerequisites/) (on Windows the C++ build tools and WebView2, which Windows 11 includes), and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/tauri/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `server/.env` as `PURPLEUME_API_SECRET`, choose a `CALL_PASSCODE` of 12 or more characters, then run `npm run dev`. It listens on http://127.0.0.1:3001.
3. In another terminal, start the app:

   ```sh
   cd purpleume-examples/tauri
   npm install
   npm run tauri dev
   ```

   The first run compiles the Rust side, which takes a few minutes. To use a token server that is deployed, start the app with `TOKEN_SERVER_URL=https://<your token server>`.
4. Type a name, keep the room `team`, type the passcode and press **Join**. The system asks for the camera and the microphone; allow both.
5. Join the same room from a second computer, or from a browser on this one: `npm run dev` alone serves the page on http://localhost:1420, which the token server allows. In a browser the page asks `VITE_TOKEN_SERVER_URL`, or http://127.0.0.1:3001 when it is not set.

Use headphones or mute the speakers, or two copies on one computer will feed back.

### The token server on Vercel or Railway

The Vercel button above creates a project from `tauri/server` and asks for the two values; the function answers `POST https://<project>.vercel.app/api/token`. On Railway, create a service from this repository with the root directory `tauri/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **Where the tokens come from.** At start the Rust side reads `TOKEN_SERVER_URL` (default `http://127.0.0.1:3001`) and accepts only an origin: `http://` or `https://`, a host and a port. The page asks for it with `invoke('token_server')`.
2. **The token stays outside the app.** The page posts `{ room, name }` to `<server>/api/token` with the passcode as a Bearer token. The server checks the passcode in constant time and signs a token locally with `new AccessToken({ apiSecret }).mint()`: camera and microphone in `sources`, `message: false`, valid for ten minutes. The first answer carries a new identity (`desk-<random>`); the page sends it back when the SDK reconnects and calls `getToken`, so it stays the same participant.
3. **CORS.** The page's origin is `http://tauri.localhost` on Windows, `tauri://localhost` on macOS and Linux, and `http://localhost:1420` in `tauri dev`. The token server answers these by default (`CORS_ORIGINS`) and no other site.
4. **The call.** `Room.connect(token, { getToken })` joins; the page publishes the camera and the microphone, gives each subscribed video a tile and each audio track a hidden `<audio>` element. The camera menu lists cameras with `enumerateDevices` and fills again on `devicesChanged`; choosing one unpublishes the camera and publishes it again from that device.
5. **What the page may load.** The Content Security Policy in `tauri.conf.json` loads only the app's own scripts and lets the page connect to `https:` and `wss:` (purpleUMe and a deployed token server) and to the token server on this computer. The capability `default` gives the main window the core APIs only; the app's three commands are its own.
6. **Leaving.** The page calls `set_in_call(true)` after joining. Closing the window during a call does not close it at once: the Rust side prevents it, emits `leave-call`, the page calls `room.disconnect()` and then `left`, and the window closes (after 1.5 seconds in any case). The others see you leave at once.

## Package it

`npm run tauri build` makes the installers for the system you run it on: MSI and NSIS on Windows, `.app` and `.dmg` on macOS, `.deb`, `.rpm` and AppImage on Linux. Sign the Windows build, and sign and notarize the macOS build; [`src-tauri/Entitlements.plist`](src-tauri/Entitlements.plist) grants the camera and the microphone under the hardened runtime, and [`src-tauri/Info.plist`](src-tauri/Info.plist) holds the prompt texts. Change `identifier` in `tauri.conf.json` to your own.

## Before you go live

- **Your sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app. Sign the person in to your backend instead, and check in [`server/lib/token.mjs`](server/lib/token.mjs) who may join which room.
- **The token server's address.** Change `DEFAULT_TOKEN_SERVER` in [`src-tauri/src/lib.rs`](src-tauri/src/lib.rs) to your server's `https://` address in the build you ship, and narrow `connect-src` in the Content Security Policy to it and to `*.purpleume.com`.
- **No secret in the app.** A desktop binary can be unpacked. Keep `PURPLEUME_API_SECRET` on the token server, even for internal tools.
- **Test each WebView.** The call runs in whatever WebView the system has. On Linux, WebKitGTK needs WebRTC enabled in the distribution's build; test calls on every system you ship to, and keep WebView2 current on Windows.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `The token server at http://127.0.0.1:3001 did not answer` | Start the token server, or start the app with `TOKEN_SERVER_URL` set |
| `TOKEN_SERVER_URL must ...` | Give only the origin, such as `https://tokens.example.com` |
| `wrong passcode` | Type the value of `CALL_PASSCODE` |
| `the token server has no API key` or `has no passcode` | Put both values in `server/.env` (or the host's variables) and restart the token server |
| `did not answer` with a deployed server | Add the app's origin to `CORS_ORIGINS` if you changed it, and check the Content Security Policy |
| `Allow the camera and microphone ...` | Allow the app in the system's privacy settings for the camera and the microphone, then join again |
| `cargo` fails on Linux with a missing `webkit2gtk-4.1` | Install the packages from Tauri's prerequisites |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd src-tauri && cargo test)
cd server && npm test
```

The first runs the tests of the token request and its errors, the join form's checks and the error texts. The second runs the Rust tests of the token server's address. The third runs the tests of the token endpoint: the passcode, the room, name and identity, the grants and lifetime, CORS for the app's page, and the missing settings. No request goes to purpleUMe, and no window opens. [`ci.sh`](ci.sh) runs all three on Ubuntu, with the WebKitGTK packages.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
