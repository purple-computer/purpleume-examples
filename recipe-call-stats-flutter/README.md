# A connection stats panel for a Flutter video call

A Flutter call with a stats panel for the user and for support: round trip, packet loss, bitrates up and down, the network path, the node and the SDK's quality summary, from `Room.getStats()` every two seconds, with a one-minute round-trip sparkline and a **Copy diagnostics** button. The panel opens from the app bar; while it is closed nothing is polled. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package; a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-stats-flutter%2Fserver&project-name=recipe-call-stats-flutter&repository-name=recipe-call-stats-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/stats.dart`](lib/stats.dart) | Formatting, the red thresholds (300 ms, 3 %), the last minute of samples (`StatsHistory`) and the report (`diagnosticsReport`) |
| [`lib/call_page.dart`](lib/call_page.dart) | Joins the room; `_togglePanel()` and `_sample()` poll `room.getStats()` every two seconds while the panel is open; draws the panel, the sparkline and the copy button |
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
   cd purpleume-examples/recipe-call-stats-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-call-stats-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the token server on your computer at `10.0.2.2:3001`, the iOS Simulator at `127.0.0.1:3001`.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

Tap the chart icon in the app bar to open the panel. Leave in the other emulator and watch **Receiving** fall.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-call-stats-flutter/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **Hidden until asked for.** The chart icon starts a `Timer.periodic` of two seconds and opens the panel; tapping again cancels the timer and removes the panel.
3. **One summary every two seconds.** Each tick calls `room.getStats()`. It returns `RoomStats` with `rttMs`, `packetLoss` (0 to 1, the worse of sending and receiving), `bitrateUp` and `bitrateDown` in bits per second, `connectionType` (`udp`, `tcp` or `relay`) and a `timestamp`. The SDK has already turned the counters into rates, so the app only formats them. `rttMs` and `packetLoss` are `null` until measured and show a dash.
4. **Next to the numbers.** `room.connectionInfo.via` says which kind of node the call went through (an edge, a core or the region's own URL), and `localParticipant.connectionQuality` gives the SDK's summary (`excellent`, `good`, `poor`, `lost`).
5. **History and thresholds.** `StatsHistory` keeps the last 30 samples, one minute, and the round trips are drawn with a `CustomPainter`. A number turns red above 300 ms of round trip or 3 % of loss.
6. **Reconnecting.** `getStats()` needs a connected room, so ticks are skipped while `room.state` is not `connected` and the panel keeps its last values. `Reconnected` clears the history, since rates from before the reconnect would mislead.
7. **Copy diagnostics.** The button writes JSON with `Clipboard.setData`: the room name and session id, the connection info, your quality and the samples. No media and no participant names.
8. **Closing.** Closing the panel, leaving, or the end of the room cancels the timer, so `getStats()` never runs on a closed room.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `flutter run --dart-define=TOKEN_SERVER=https://your-token-server.example`. Values from `--dart-define` are compiled into the app; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Debug builds allow `http://` to `10.0.2.2` and `127.0.0.1` ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Reports are user data.** A report holds the room name and the node. Treat it like any support attachment.
- **Reading the numbers.** Loss on a weak uplink, a high round trip behind a VPN, or `relay` on a network that blocks UDP each point somewhere different; when the user's own network looks at fault, send them to the [network test](https://purpleume.com/network-test/), which measures without joining a call.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server` | Start `npm run dev` in `server/`. On a phone, deploy the server and build with `--dart-define=TOKEN_SERVER=...` |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| `-` for round trip and loss | The first measurement takes a second or two after joining |
| Path shows `relay` | The network blocks direct UDP and media goes through a relay; expect a higher round trip |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the stats logic (formatting, the dash for values not measured yet, the thresholds, the one-minute history, the report), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
