# A responsive video grid in Flutter

A grid that fits one person or many: `LayoutBuilder` gives the space, `bestGrid` picks the column count that makes the 16:9 tiles largest, `GridView` holds the native video views, and a `ChangeNotifier` keeps the page and the order. You stay first and everyone else in the order they came, people without video show initials, and large rooms are split into pages whose hidden cameras are not received at all. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package; a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-grid-layout-flutter%2Fserver&project-name=recipe-grid-layout-flutter&repository-name=recipe-grid-layout-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/layout.dart`](lib/layout.dart) | `bestGrid` (the column count), `TileOrder` (a stable order), pages, the subscription plan, the layer for a tile width, and initials |
| [`lib/call_page.dart`](lib/call_page.dart) | `GridController` (the page and the order; subscribes the cameras on the page and sets their layer), the grid with `LayoutBuilder` and `GridView`, and the tiles |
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
   cd purpleume-examples/recipe-grid-layout-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-grid-layout-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the token server on your computer at `10.0.2.2:3001`, the iOS Simulator at `127.0.0.1:3001`.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

Rotate the emulator to see the columns change. To see pages with a few people, build with `flutter run --dart-define=PER_PAGE=1`.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-grid-layout-flutter/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **A tile per participant.** The grid makes a tile for you and for everyone in `room.remoteParticipants`, so someone without a camera still has a place. Tiles exist before any video arrives.
3. **The order.** `TileOrder` gives each identity a sequence number the first time it is seen: you are first, everyone else in the order they came. The number never changes, so tiles do not jump when somebody leaves.
4. **The layout.** `bestGrid(count, width, height)` tries every column count and keeps the one with the largest 16:9 tile that fits the box. The grid is a `LayoutBuilder` around a `ListenableBuilder` on the room and the `GridController`, so it is computed again on every resize and after every event.
5. **Video and initials.** A tile shows the `VideoView` when its camera publication has a track and is neither muted (`TrackMuted`) nor paused by the server for bandwidth (`TrackPaused` / `TrackResumed`); otherwise it shows the initials, with "paused" under the name while the server holds the track back.
6. **The right layer.** After each layout, `fitQuality` calls `setQuality` on every subscribed camera with the layer for the tile width: low under 240 logical pixels, medium under 480, high above. The SDK cannot see the size of a native view, so the app tells it.
7. **Pages.** Above nine tiles (or `--dart-define=PER_PAGE=`), only one page is shown. `applySubscriptions` calls `unsubscribe()` on the cameras of people on other pages, so their video is not received at all; their audio still is. Changing pages calls `subscribe()` again.
8. **After a reconnect.** The SDK catches up with the room by itself; on `Reconnected` the controller applies the subscriptions again for the people who are there now.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `flutter run --dart-define=TOKEN_SERVER=https://your-token-server.example`. Values from `--dart-define` are compiled into the app; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Debug builds allow `http://` to `10.0.2.2` and `127.0.0.1` ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Room size.** A room holds up to 10 people on Free, 25 on Pro and 100 on Business. With many people, keep pages small on phones: every received video costs data and battery.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server` | Start `npm run dev` in `server/`. On a phone, deploy the server and build with `--dart-define=TOKEN_SERVER=...` |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| A tile shows initials and "paused" | The server holds that camera back because your downlink cannot carry it; it resumes by itself |
| Your tile shows initials in the iOS Simulator | Expected: the simulator has no camera |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the layout (the column count for phones and wide screens, tiles that never overflow, the stable order, pages, the subscription plan, the layer for a width, initials), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
