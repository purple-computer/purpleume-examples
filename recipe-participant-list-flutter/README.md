# A live participant list in Flutter

A list of who is in the call, under the video: you first, then everyone else in the order they came, each with a microphone and camera state and a connection quality dot. When someone leaves, a line says why: they left, were removed, lost their connection. A `ChangeNotifier` keeps the list in step with the room's events, and only the rows that changed are rebuilt. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package; a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-list-flutter%2Fserver&project-name=recipe-participant-list-flutter&repository-name=recipe-participant-list-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/roster.dart`](lib/roster.dart) | `Member` (one row, compared by value), `Roster` (the list, a `ChangeNotifier` with a `ValueNotifier` per row) and the leave lines (`leftLine`) |
| [`lib/call_page.dart`](lib/call_page.dart) | Joins the room, turns the room's state into rows after every event, and draws the video strip, the list, the leave lines and the **Mute** button |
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
   cd purpleume-examples/recipe-participant-list-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-participant-list-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the token server on your computer at `10.0.2.2:3001`, the iOS Simulator at `127.0.0.1:3001`.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

Tap **Mute / unmute** and watch your row change; leave in the other emulator and a line says so.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-participant-list-flutter/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **The starting state.** `Room.connect` returns with `room.remoteParticipants` already filled. The app syncs the roster from `room.localParticipant` and those participants. `ParticipantJoined` fires only for people who come later.
3. **One sync after every event.** `_sync` builds a `Member` for each participant from the room's state and hands them to `Roster.sync`, which adds newcomers at the end, updates each row in place and drops who is gone. The roster notifies its own listeners only when the set of people changed; each row's `ValueNotifier` fires only when that `Member` differs.
4. **Only changed rows rebuild.** The list is a `ListenableBuilder` on the roster around a `ListView.builder`, and every row is a `ValueListenableBuilder` keyed by identity. The `Room` itself notifies after every event, including each quality change; listening to it directly would rebuild every row each time.
5. **Microphone and camera.** Each state reads `participant.getPublication(TrackSource.microphone | camera)`: no publication is `off`, `muted` is `muted`. **Mute / unmute** uses `setMuted`, so the track stays published and the others see `muted`, not `off`.
6. **Joins and leaves.** `ParticipantLeft` carries a `reason`; `leftLine` turns `left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced` and `room_closed` into a line, with a default for reasons a newer server may add.
7. **Names.** The token carries the name typed at join, and the SDK gives it back as `participant.name`. The identity stays an id (`guest-<uuid>`).
8. **Reconnecting.** On `Reconnecting` the list is greyed out. On `Reconnected` the SDK has caught up with the room; the app syncs again, and each member that sync dropped gets a "left while you were reconnecting" line.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `flutter run --dart-define=TOKEN_SERVER=https://your-token-server.example`. Values from `--dart-define` are compiled into the app; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Debug builds allow `http://` to `10.0.2.2` and `127.0.0.1` ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Names come from the server.** Take the display name from your user's profile on the server instead of the form, so nobody can join as someone else's name.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server` | Start `npm run dev` in `server/`. On a phone, deploy the server and build with `--dart-define=TOKEN_SERVER=...` |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| Your row shows `camera off` in the iOS Simulator | Expected: the simulator has no camera |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the roster (you first and the order of arrival, notifications only on join and leave, a row that notifies only when it changes, who sync dropped, the leave lines), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
