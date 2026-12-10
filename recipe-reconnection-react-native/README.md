# Reconnection in a React Native video call

Phones switch from Wi-Fi to mobile data, lose signal in a lift and go to the background. The purpleUMe React Native SDK reconnects by itself; this app shows what is happening while it does: a banner with the attempt number, the video dimmed, a short buzz on the first attempt, a line when the call is back, and an end screen with the right next step when it is over for good. `AppState` tells a drop that follows the background from a network failure. The token server hands out two-minute tokens, and `getToken` fetches a new one for the same person whenever a reconnect needs it. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reconnection-react-native%2Fserver&project-name=recipe-reconnection-react-native&repository-name=recipe-reconnection-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/connection.ts`](src/connection.ts) | The banner text per attempt, the line on `reconnected`, the end screen per `DisconnectReason` (`endScreenFor`), and `AppStateLog` |
| [`App.tsx`](App.tsx) | Joins with `getToken` and a reconnect policy, handles `reconnecting`, `reconnected` and `disconnected`, and draws the banner, the dimmed video and the end screen |
| [`src/token.ts`](src/token.ts) | Asks the token server for a token, and again with the seat when the SDK reconnects (`getToken`) |
| [`src/JoinForm.tsx`](src/JoinForm.tsx) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone for two minutes, and a seat for a fresh one |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone, network and vibration permissions |
| [`Info.plist`](ios/Reconnection/Info.plist) | Why the app uses the camera and the microphone |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reconnection-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-reconnection-react-native` folder:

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

To see a reconnect, turn on airplane mode in the emulator for a few seconds and off again. Wait more than two minutes after joining first, and the reconnect needs a fresh token from `getToken`. To see the background case, press Home for a while during the call and come back.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-reconnection-react-native/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **A short token and `getToken`.** The token is valid for two minutes, which is enough to join. A token is checked when someone joins, and a reconnect is a join: once the first token has expired, the SDK calls `getToken`, passed to `Room.connect`, and uses what it returns.
2. **The same person.** `TokenClient` sends back the seat that came with the first token: the identity and an HMAC of it and the room, which only the server can make. The server answers with a token for that identity, so the others do not see someone new join. Without a valid seat, nobody can ask for somebody else's identity.
3. **While the SDK retries.** `reconnecting` fires once per attempt with `attempt` and `delayMs`. The app shows a banner, "Connection lost. Reconnecting, attempt 2 (after 480 ms)...", dims the video and, on the first attempt, buzzes once with `Vibration`: the phone may be at the ear. The SDK first tries to resume the session, with backoff from 300 ms up to 5 s between attempts; the `reconnect` option in `App.tsx` writes these defaults out to show where to tune them.
4. **The background.** The operating system pauses an app in the background, and its connection can go with it. `AppStateLog` remembers when the app went away and came back; a drop while it is away or within 15 seconds of its return reads "The app was in the background. Reconnecting..." instead of "Connection lost".
5. **Back.** `reconnected` fires with `resumed`. `true`: the same session, participant and track ids unchanged; the others saw nothing. `false`: the SDK joined again as a new session; it published your camera and microphone again, the track ids changed, and the others saw you leave and come back.
6. **Views by track id.** Each `<VideoView>` is keyed by its track sid. After a new session the sids change, so the old native views go away and new ones show the new tracks, with no frozen picture left behind.
7. **When it is over.** `disconnected` fires once with a `reason`. `endScreenFor` in `connection.ts` picks the words: `reconnect_failed` offers **Rejoin** and the network test, `unauthorized` asks to sign in again, `kicked`, `room_closed` and `replaced` explain and offer no Rejoin, and a room closed for the spending limit says so. **Rejoin** calls `Room.connect` again: a room object is single-use once disconnected.
8. **Publishing apart from joining.** The camera and microphone are published after `Room.connect` in a separate `try`. A drop while they are being published shows a line instead of ending a call that the SDK can still bring back.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The seat.** It is signed with your API key secret and tied to the room. In your application, take the identity from your user id instead, and check on every token request that the user may still be in that room.
- **Calls in the background.** The SDK keeps the connection, but the operating system stops the camera in the background, and keeping the audio running needs the app's own setup: the `audio` background mode on iOS, a foreground service on Android.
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
| The banner stays and then the end screen shows `reconnect_failed` | The SDK made all its attempts. Check the emulator's network, then **Rejoin** |
| The end screen says **Your access expired** | The token server refused the fresh token, or the seat was for another room. Join again from the form |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` in an Android build on Windows | The native build nests deep folders. Clone the repository into a short folder such as `C:\src` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the reconnection logic (the banner text with and without the background, `AppStateLog`, the line for a resumed and a new session, the end screen and Rejoin per reason, the spending limit), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the two-minute lifetime, `GET /healthz`). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests, and `bash ci.sh` runs all of it.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [reconnection and tokens](https://purpleume.com/docs/reconnection/), [server SDKs](https://purpleume.com/docs/server-sdks/).
