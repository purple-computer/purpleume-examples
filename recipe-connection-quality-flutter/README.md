# Connection quality per participant, in Flutter

A Flutter call screen that answers "is it me or them?". Every tile has three signal bars from the SDK's `ConnectionQualityChanged` event, with a tooltip that says whose link is weak; your own bars sit in the app bar. Your tile gets a **Reconnecting** overlay while the SDK restores a dropped connection, and after 20 seconds of weak quality the app offers to turn your camera off so your voice keeps going. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package; a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-connection-quality-flutter%2Fserver&project-name=recipe-connection-quality-flutter&repository-name=recipe-connection-quality-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/quality.dart`](lib/quality.dart) | Bars and tooltip words for each quality, a notifier per participant (`QualityBoard`), and the 20-second watch on your own weak quality (`PoorWatch`) |
| [`lib/call_page.dart`](lib/call_page.dart) | Joins the room, handles the events, draws the tiles, the bars, the overlay and the camera suggestion |
| [`lib/token.dart`](lib/token.dart) | Asks the token server for a token, and again when the SDK reconnects |
| [`lib/main.dart`](lib/main.dart) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`android/build.gradle.kts`](android/build.gradle.kts) | Adds the Maven repository of the purpleUMe Android SDK |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-connection-quality-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-connection-quality-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the token server on your computer at `10.0.2.2:3001`, the iOS Simulator at `127.0.0.1:3001`.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

To see the bars drop, open the emulator's **Extended controls > Cellular** and set the network type to GSM or the signal strength to poor; to see the overlay, turn on airplane mode for a few seconds and off again.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-connection-quality-flutter/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token, so a reconnect stays the same participant.
2. **One handler for everyone.** `ConnectionQualityChanged` says whose quality changed (`excellent`, `good`, `poor` or `lost`). The app puts it in `QualityBoard`, which keeps one `ValueNotifier` per identity. New tiles start from `participant.connectionQuality`, which reads `good` until the first measurement.
3. **Bars apart from the video.** Each tile is a `Stack`: the `VideoView` at the bottom, the bars on top inside a `ValueListenableBuilder` on that participant's notifier. The grid rebuilds from the room (who is there, which tracks); a quality change repaints the bars of one participant.
4. **Whose link.** The tooltip on someone else's weak bars says their link is the weak one, not yours; your own weak bars name the usual causes (weak Wi-Fi, a busy upload, a VPN).
5. **Staying weak.** `PoorWatch` counts how long your own quality has been `poor` or `lost`. Quality events arrive only on a change, so a one-second timer calls `check` too. After 20 seconds it shows the suggestion once per weak spell; **Turn camera off** calls `unpublishSource(TrackSource.camera)` and the microphone stays on. **Camera on** publishes it again.
6. **Reconnecting.** `Room.connect(token, options: ConnectOptions(getToken: ...))` lets the SDK fetch a fresh token when it reconnects. `Reconnecting` puts the overlay on your tile with the attempt number, `Reconnected` removes it and drops the bars of people who left meanwhile, and `Disconnected` returns to the join form with the reason.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `flutter run --dart-define=TOKEN_SERVER=https://your-token-server.example`. Values from `--dart-define` are compiled into the app; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Debug builds allow `http://` to `10.0.2.2` and `127.0.0.1` ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Bars are a summary.** For numbers (round trip, packet loss, bitrates), see the [`recipe-call-stats-flutter`](../recipe-call-stats-flutter/) example; send people whose quality stays weak to the [network test](https://purpleume.com/network-test/).
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server` | Start `npm run dev` in `server/`. On a phone, deploy the server and build with `--dart-define=TOKEN_SERVER=...` |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The bars stay at two | Quality reads `good` until the first measurement; they change within a few seconds of media flowing |
| The overlay does not go away | The SDK makes up to ten attempts, then `Disconnected` returns to the join form |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the quality logic (bars, tooltip words, the 20-second watch once per weak spell, the notifiers per participant), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
