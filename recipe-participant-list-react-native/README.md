# A live participant list in a React Native call

Who is in the call, kept right: one row per person with the microphone and camera state, you first and everyone else in the order they came, a line when someone leaves and why, and a list that corrects itself after the app was in the background or the SDK reconnected. The rows are rebuilt from the room's state after every event and memoized, so a mute re-renders one row. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-list-react-native%2Fserver&project-name=recipe-participant-list-react-native&repository-name=recipe-participant-list-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/roster.ts`](src/roster.ts) | `Member` (one row), `memberOf` (a row from a participant), `Roster` (the order, and the same object for an unchanged row) and the leave lines (`leftLine`) |
| [`App.tsx`](App.tsx) | Joins the room, syncs the rows after every event, on `reconnected` and when `AppState` turns `active`, and draws the video strip, the list, the leave lines and **Mute** |
| [`src/token.ts`](src/token.ts) | Asks the token server for a token, and again with the seat when the SDK reconnects (`getToken`) |
| [`src/JoinForm.tsx`](src/JoinForm.tsx) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`Info.plist`](ios/ParticipantList/Info.plist) | Why the app uses the camera and the microphone |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-participant-list-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-participant-list-react-native` folder:

   ```sh
   npm install
   ```

   Android emulator, or a phone on USB: forward its port 3001 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches the token server at `127.0.0.1:3001`.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. Allow the camera and microphone, enter your name and the passcode, and tap **Join**. To have someone to call, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

Tap **Mute** and watch your row change in the other app; leave there and a line says so.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-participant-list-react-native/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it and the room), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **The starting state.** `Room.connect` resolves with `room.remoteParticipants` already filled. The app syncs the list from `room.localParticipant` and those participants at once; `participantJoined` fires only for people who come later.
3. **One sync after every event.** `sync` builds a `Member` for each participant from the room's state and hands them to `Roster.sync`, which keeps the order (you first, then by arrival), keeps the same object for a row that did not change, and returns who is gone. It runs on `participantJoined`, `participantLeft`, `trackPublished`, `trackUnpublished`, `trackMuted` and `connectionQuality`. Rebuilding from the room, instead of patching rows per event, means a missed event cannot leave a wrong row behind.
4. **Only changed rows re-render.** The `FlatList` is keyed by identity and each row is a `memo` component. An unchanged row is the same object, so React skips it; the room fires an event for every quality change, and only that person's row draws again.
5. **Microphone and camera.** Each state reads `participant.getPublication('microphone' | 'camera')`: no publication is `off`, `muted` is `muted`. **Mute** uses `setMuted`, so the track stays published and the others see `muted`, not `off`. When the server has muted you, unmuting is refused with `forbidden` and the app says only the server can lift it.
6. **Joins and leaves.** `participantLeft` carries a `reason`; `leftLine` turns `left`, `kicked`, `banned`, `moderation`, `timeout` and `replaced` into a line, with a default for reasons a newer server may add. The names come from the token (`participant.name`); the identity stays an id (`guest-<uuid>`).
7. **Back from the background, or reconnected.** A phone in the background can miss events. When `AppState` turns `active`, the app syncs again from the room. On `reconnecting` the list is greyed out; on `reconnected` the SDK has caught up with the room, the app syncs, and each member that sync dropped gets a "left while you were away" line.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **Names come from the server.** Take the display name from your user's profile on the server instead of the form, so nobody can join as someone else's name.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and put its `https://` address in `TOKEN_SERVER` in [`src/token.ts`](src/token.ts). Put the address in the app, never the API key secret or the passcode.
- **Plain HTTP.** `http://` to `127.0.0.1` works here because React Native allows clear text in debug builds on Android, and `NSAllowsLocalNetworking` allows it on iOS. Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On Android, run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts or the cable is unplugged |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| Your row shows `cam off` in the iOS Simulator | The simulator has no camera; `publishCamera` succeeds and sends no pictures. Run on an emulator or a phone |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` in an Android build on Windows | The native build nests deep folders. Clone the repository into a short folder such as `C:\src` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the list (a row from the publications, the order after re-syncs, the same object for an unchanged row, who is gone, the leave line per reason), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests, and `bash ci.sh` runs all of it.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
