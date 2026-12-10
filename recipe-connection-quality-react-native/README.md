# Connection quality per participant, in React Native

A React Native call screen that answers "is it me or them?". Every tile has three signal bars from the SDK's `connectionQuality` event, with an accessibility label that says whose link is weak. Your tile gets a **Reconnecting** overlay while the SDK restores a dropped connection, after 20 seconds of weak quality the app offers to turn your camera off so your voice keeps going, and a line says when the phone moves between Wi-Fi and mobile data. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) and [`@react-native-community/netinfo`](https://www.npmjs.com/package/@react-native-community/netinfo); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-connection-quality-react-native%2Fserver&project-name=recipe-connection-quality-react-native&repository-name=recipe-connection-quality-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/quality.ts`](src/quality.ts) | Bars and words for each quality, the 20-second watch on your own weak quality (`PoorWatch`), and `networkNotice()` for network changes |
| [`App.tsx`](App.tsx) | Joins the room, handles the events, draws the tiles, the bars, the overlay and the camera suggestion |
| [`src/tokenClient.ts`](src/tokenClient.ts) | Asks the token server for a token, and again when the SDK reconnects |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-connection-quality-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-connection-quality-react-native` folder and start it:

   ```sh
   npm install
   npm run android
   ```

   For iOS, install the pods once, then start the app:

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; [`src/config.ts`](src/config.ts) picks the right one.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers.

To see the bars drop, open the emulator's **Extended controls > Cellular** and set the network type to GSM or the signal strength to poor; to see the overlay and the network line, turn on airplane mode for a few seconds and off again.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-connection-quality-react-native/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and the app sends it back when the SDK asks for a fresh token, so a reconnect stays the same participant.
2. **One handler for everyone.** `connectionQuality` says whose quality changed (`excellent`, `good`, `poor` or `lost`). The tiles read `participant.connectionQuality`, which reads `good` until the first measurement, and draw three bars.
3. **Whose link.** The label of someone else's weak tile says their link is the weak one, not yours; your own weak bars name the usual causes (weak Wi-Fi, a busy upload, a VPN).
4. **Staying weak.** `PoorWatch` counts how long your own quality has been `poor` or `lost`. Quality events arrive only on a change, so a one-second timer calls `check` too. After 20 seconds it shows the suggestion once per weak spell; **Turn camera off** calls `unpublish('camera')` and the microphone stays on. **Camera on** publishes it again.
5. **Reconnecting.** `Room.connect(token, { getToken })` lets the SDK fetch a fresh token when it reconnects. `reconnecting` puts the overlay on your tile with the attempt number, `reconnected` removes it, and `disconnected` returns to the join form with the reason.
6. **The phone's network.** `NetInfo.addEventListener` reports the network type. `networkNotice()` says "Moved from Wi-Fi to mobile data" (video may use more of the data plan), "No network" or "Online again". WebRTC moves the call to the new network by itself; a gap long enough shows the overlay.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Put the address there, never the API key secret or the passcode. Plain `http://` to your computer works because Android allows it in debug builds and `NSAllowsLocalNetworking` allows it on iOS; remove `NSAllowsLocalNetworking` before you ship.
- **Bars are a summary.** For numbers (round trip, packet loss, bitrates), see the [`recipe-call-stats-react-native`](../recipe-call-stats-react-native/) example; send people whose quality stays weak to the [network test](https://purpleume.com/network-test/).
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC and NetInfo read the network state, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` in `src/config.ts` to the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `... no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The bars stay at two | Quality reads `good` until the first measurement; they change within a few seconds of media flowing |
| The overlay does not go away | The SDK makes several attempts, then `disconnected` returns to the join form |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` when building on Windows | Clone into a short folder such as `C:\src`, or map this folder to a drive letter with `subst` and build from there |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the quality logic (bars, the words, the 20-second watch once per weak spell, the network lines), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests; `ci.sh` runs all of them.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [reconnection](https://purpleume.com/docs/reconnection/).
