# Reconnection in a Flutter video call

Phones switch from Wi-Fi to mobile data, lose signal in a lift and go to sleep. The purpleUMe Flutter SDK reconnects by itself; this app shows what is happening while it does: a banner with the attempt number, the video dimmed, a short line when the call is back, and an end screen with the right next step when it is over for good. The token server hands out two-minute tokens, and `getToken` fetches a new one for the same person whenever a reconnect needs it. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package; a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reconnection-flutter%2Fserver&project-name=recipe-reconnection-flutter&repository-name=recipe-reconnection-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/connection.dart`](lib/connection.dart) | The banner text per attempt, the line on `Reconnected`, and the end screen per `DisconnectReason` (`endScreenFor`) |
| [`lib/call_page.dart`](lib/call_page.dart) | Joins with `getToken` and a `ReconnectPolicy`, handles `Reconnecting`, `Reconnected` and `Disconnected`, and draws the banner, the dimmed video and the end screen |
| [`lib/token.dart`](lib/token.dart) | Asks the token server for a token, and again when the SDK reconnects |
| [`lib/main.dart`](lib/main.dart) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone for two minutes, and a seat for a fresh one |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`android/build.gradle.kts`](android/build.gradle.kts) | Adds the Maven repository of the purpleUMe Android SDK |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reconnection-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-reconnection-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the token server on your computer at `10.0.2.2:3001`, the iOS Simulator at `127.0.0.1:3001`.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

To see a reconnect, turn on airplane mode in the emulator for a few seconds and off again. Wait more than two minutes after joining first, and the reconnect needs a fresh token from `getToken`.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-reconnection-flutter/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **A short token and `getToken`.** The token is valid for two minutes, which is enough to join. A token is checked when someone joins, and a reconnect is a join: once the first token has expired, the SDK calls `getToken`, passed in `ConnectOptions`, and uses what it returns.
2. **The same person.** `TokenClient` sends back the seat that came with the first token: the identity and an HMAC of it and the room, which only the server can make. The server answers with a token for that identity, so the others do not see someone new join. Without a valid seat, nobody can ask for somebody else's identity.
3. **While the SDK retries.** `Reconnecting` fires once per attempt with `attempt` and `delayMs`. The app shows a banner, "Connection lost. Reconnecting, attempt 2 (after 480 ms)...", and dims the video. The SDK first tries to resume the session, with backoff from 300 ms up to 5 s between attempts. The `ReconnectPolicy` in `call_page.dart` writes these defaults out to show where to tune them.
4. **Back.** `Reconnected` fires with `resumed`. `true`: the same session, participant and track ids unchanged; the others saw nothing. `false`: the SDK joined again as a new session; it published your camera and microphone again, the track ids changed, and the others saw you leave and come back.
5. **Views by track id.** Each `VideoView` is keyed by its track sid. After a new session the sids change, so the old native views go away and new ones show the new tracks, with no frozen picture left behind.
6. **When it is over.** `Disconnected` fires once with a `reason`. `endScreenFor` in `connection.dart` picks the words: `reconnect_failed` offers **Rejoin** and the network test, `unauthorized` asks to sign in again, `kicked`, `room_closed` and `replaced` explain and offer no Rejoin, and a room closed for the spending limit says so. **Rejoin** calls `Room.connect` again: a room object is single-use once disconnected.
7. **Publishing apart from joining.** The camera and microphone are published after `Room.connect` in a separate `try`. A drop while they are being published shows a line instead of ending a call that the SDK can still bring back.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `flutter run --dart-define=TOKEN_SERVER=https://your-token-server.example`. Values from `--dart-define` are compiled into the app; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Debug builds allow `http://` to `10.0.2.2` and `127.0.0.1` ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **The seat.** It is signed with your API key secret and tied to the room. In your application, take the identity from your user id instead, and check on every token request that the user may still be in that room.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server` | Start `npm run dev` in `server/`. On a phone, deploy the server and build with `--dart-define=TOKEN_SERVER=...` |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The banner stays and then the end screen shows `reconnect_failed` | The SDK made all its attempts. Check the emulator's network, then **Rejoin** |
| `seat: not for this room` | The room changed since the first token; join again from the form |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the reconnection logic (the banner text, the line for a resumed and a new session, the end screen and Rejoin per reason, the spending limit), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
