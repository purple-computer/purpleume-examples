# Video call with Ionic and Capacitor

An Ionic app for Android and iOS that joins a video call: type a name, a room and the team's passcode, and you are in the room with your camera and microphone, with **Mute**, **Stop camera**, **Flip** (front and back camera) and **Leave**. The page runs [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), the same Web SDK as a browser, inside the Capacitor WebView; the native projects in [`android/`](android/) and [`ios/`](ios/) declare the camera and microphone permissions; a small token server in [`server/`](server/) signs the tokens, so the app never holds the API key secret. The UI is built from Ionic's web components (`@ionic/core`), without a framework.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Each participant counts, so larger calls use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=ionic-capacitor%2Fserver&project-name=ionic-capacitor-token-server&repository-name=ionic-capacitor-token-server&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built with Android Studio and Xcode. [`server/railway.json`](server/railway.json) deploys the token server to Railway instead.

| File | What it does |
| --- | --- |
| [`src/main.js`](src/main.js) | The app: Ionic components, the token request (Capacitor's native HTTP in the app, fetch in a browser), `Room.connect`, the camera and microphone, tiles, mute, flip, leave |
| [`src/lib/token.js`](src/lib/token.js), [`src/lib/describe.js`](src/lib/describe.js) | The token server's address and request, the checks of the join form and the texts of errors, kept apart from Capacitor for the tests |
| [`index.html`](index.html), [`src/style.css`](src/style.css) | The page: `ion-app`, header, join form, tiles and the footer with the buttons |
| [`capacitor.config.json`](capacitor.config.json) | The app's id and name, and `dist/` as the web assets |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | `CAMERA`, `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`, which Capacitor asks for when the page wants them |
| [`android/app/src/debug/`](android/app/src/debug/) | Debug builds only: plain `http://` to `10.0.2.2` and `localhost`, for the token server on your computer |
| [`ios/App/App/Info.plist`](ios/App/App/Info.plist) | The texts of the camera and microphone prompts, and local networking for the Simulator |
| [`server/lib/token.mjs`](server/lib/token.mjs) | The token endpoint: checks the passcode and signs the token with `@purpleume/server` |
| [`server/api/token.mjs`](server/api/token.mjs), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The token server's container and Railway settings, and the checks of the app, the Android build and the server |

## Run it

You need Node.js 22 or later, Android Studio (with Java 21, which it includes) for Android, Xcode 16 or later on a Mac for iOS, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ionic-capacitor/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `server/.env` as `PURPLEUME_API_SECRET`, choose a `CALL_PASSCODE` of 12 or more characters, then run `npm run dev`. It listens on http://127.0.0.1:3001.
3. In another terminal, build the app and open it in Android Studio:

   ```sh
   cd purpleume-examples/ionic-capacitor
   npm install
   npm run android
   ```

   Press **Run** with an emulator. The emulator reaches the token server on your computer at `http://10.0.2.2:3001`. For iOS, run `npm run ios` on a Mac and press **Run** in Xcode with a Simulator, which uses `http://localhost:3001`.
4. Type a name, keep the room `team`, type the passcode and press **Join**. Android asks for the camera and the microphone the first time; allow both.
5. Join the same room from a second device, or from a browser: `npm run dev` serves the same app on http://localhost:5173, which the token server allows by default (`CORS_ORIGINS`).

On a phone, `10.0.2.2` and `localhost` do not reach your computer: deploy the token server (below), put its `https://` address in `.env` as `VITE_TOKEN_SERVER_URL`, and build again.

### The token server on Vercel or Railway

The Vercel button above creates a project from `ionic-capacitor/server` and asks for the two values; the function answers `POST https://<project>.vercel.app/api/token`. On Railway, create a service from this repository with the root directory `ionic-capacitor/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The token stays outside the app.** The app posts `{ room, name }` to `<VITE_TOKEN_SERVER_URL>/api/token` with the passcode as a Bearer token. The server checks the passcode in constant time and signs a token locally with `new AccessToken({ apiSecret }).mint()`: camera and microphone in `sources`, `message: false`, valid for ten minutes. The first answer carries a new identity (`app-<random>`); the app sends it back when the SDK reconnects and calls `getToken`, so it stays the same participant.
2. **Native HTTP for the token.** On Android the WebView's page is `https://localhost`, and a `fetch` from there to an `http://` server would be blocked as mixed content. In the app, the request goes through `CapacitorHttp.post`, which runs natively and needs no CORS; in a browser, through `fetch`. Debug builds allow plain `http://` to `10.0.2.2` and `localhost` only; release builds need `https://`.
3. **Camera and microphone in the WebView.** The SDK's `publishCamera` and `publishMicrophone` call `getUserMedia`. On Android, Capacitor's WebView answers the page's request with the system dialog for `CAMERA` and `RECORD_AUDIO`, which the manifest declares. On iOS, WKWebView asks with the texts of `NSCameraUsageDescription` and `NSMicrophoneUsageDescription`.
4. **The call.** `Room.connect(token, { getToken })` joins; each subscribed video gets a tile, each audio track a hidden `<audio>` element. The camera is published at 960x540 with `facingMode: 'user'`; **Flip** unpublishes it and publishes it again with `'environment'`. When the WebView does not let audio play (`playbackBlocked`), the next tap starts it.
5. **Leaving.** **Leave** calls `room.disconnect()`. The `disconnected` event says why the call ended, for example `kicked` when your server removed the participant.

## Before you go live

- **Your sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app. Sign the person in to your backend instead, and check in [`server/lib/token.mjs`](server/lib/token.mjs) who may join which room.
- **The token server's address.** Build the release with `VITE_TOKEN_SERVER_URL` set to your server's `https://` address. It is not a secret; the API key secret stays on the server.
- **The app in the background.** Android and iOS stop the camera of an app that is not in front. Decide what the app does then, for example muting the camera with `setMuted` when the app goes to the background (with `@capacitor/app`'s `appStateChange`), and tell the others.
- **Store review.** Both stores read the permission texts; write what your app does with the camera and the microphone.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `The token server at http://10.0.2.2:3001 did not answer` | Start the token server, or set `VITE_TOKEN_SERVER_URL` and build again (`npm run android`) |
| `wrong passcode` | Type the value of `CALL_PASSCODE` |
| `the token server has no API key` or `has no passcode` | Put both values in `server/.env` (or the host's variables) and restart the token server |
| `Allow the camera and microphone ...` | Allow them in the system settings for the app (Android: Settings > Apps > Video call > Permissions), then join again |
| A page in a browser says `did not answer` | Add its origin to `CORS_ORIGINS` on the token server |
| The others hear nothing until you tap | The WebView blocked audio; tap the screen once |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
cd server && npm test
```

The first runs the tests of the token server's address (`10.0.2.2` in the Android emulator), the token request and its errors, the join form's checks, the error texts and the flip between cameras. The second runs the tests of the token endpoint: the passcode, the room, name and identity, the grants and lifetime, CORS, and the missing settings. No request goes to purpleUMe. [`ci.sh`](ci.sh) also builds the Android project with `./gradlew assembleDebug`.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
