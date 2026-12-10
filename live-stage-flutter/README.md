# Live stage in Flutter

A live show with guests from the audience, for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. The host goes live from the app; viewers watch on their phones with a token that cannot publish. A viewer raises a hand, the host brings them on stage, and their app joins again with a token that can publish, so everyone sees the guest. **Send back** returns the guest to the audience. The server in `server/` keeps the stage and decides every token; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../live-stage), [Express](../live-stage-express), [Laravel](../live-stage-laravel).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-stage-flutter%2Fserver&project-name=live-stage-flutter-server&repository-name=live-stage-flutter-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%20at%20least%2012%20characters.%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the stage. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the stage in memory.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | Watch with a name, or host with the passcode |
| [`lib/watch_page.dart`](lib/watch_page.dart) | The viewer: watching, raising a hand, joining again on stage and back in the audience |
| [`lib/host_page.dart`](lib/host_page.dart) | The host: going live, the raised hands, Bring on stage, Send back |
| [`lib/stage_view.dart`](lib/stage_view.dart), [`lib/stage_logic.dart`](lib/stage_logic.dart) | The stage's tiles, and when the viewer's app must join again |
| [`lib/stage_api.dart`](lib/stage_api.dart) | The server's routes for viewers and for the host |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes and the tokens: view only, on stage, the host |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | Viewers, raised hands and the stage, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the stage in memory. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
3. In another terminal, start the app from the `live-stage-flutter` folder:

   ```sh
   flutter run
   ```

4. On one emulator or simulator, tap **Host the stream** and type the passcode. On another, type a name and tap **Watch**, then raise a hand; the host taps **Bring on stage**. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays on stage without one, with your microphone, and shows the others.

## How it works

1. **Watching.** `POST /api/join` with a name gives the app a viewer key, which it sends as `Authorization: Bearer <key>`, and a token signed with `AccessToken.mint` that has `publish: false` and no sources. The viewer's app does not ask for the camera or the microphone, and nothing it would send is accepted.
2. **Raising a hand.** `POST /api/hand` puts the hand up or down. While the hand is up or the viewer is on stage, the app asks `POST /api/me` every 2 seconds where it is. A hand that stops being asked about for 20 seconds goes down by itself.
3. **The host.** `POST /api/host/sign-in` compares the passcode in constant time and returns a session signed by the server. `POST /api/host/token` gives the host a publishing token for the identity `host`; `POST /api/host/stage`, asked every 2 seconds, lists the raised hands oldest first and the guests.
4. **Going on stage.** **Bring on stage** (`POST /api/host/bring`) puts the viewer on stage with a new stage identity, up to three guests. The viewer's app sees it on its next question, asks for the camera and microphone permissions, leaves, asks `POST /api/token` for a publishing token for the stage identity, joins again and publishes. A token's grants are fixed for its connection, so the stage is a new connection.
5. **Back to the audience.** **Send back** (`POST /api/host/send-back`) takes the viewer off the stage and removes the stage identity from the room with `ban: true`, so a stage token the app still holds cannot put the guest back. The app sees `kicked` and joins again to watch.
6. **Moderation.** The host's and the guests' tokens have `moderation: true`; a tile says when a video is hidden or not being checked.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts. Keep the rule that the server decides who is on stage and what each token allows.
- **The room.** The stage is one room, `live-stage` unless you set `STAGE_ROOM`. Run one server per show, or make the room part of your own show records.
- **The server's address.** Deploy `server/`, then build the app with its address:

  ```sh
  flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
  ```

  Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Room size.** Every viewer is a participant: the Free plan allows 10 per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Guests.** A guest on stage is seen by everyone: tell them before their camera comes on, and choose the moderation fail mode in the dashboard before you invite guests.
- **Release builds** need your signing key on Android and your team on iOS. The package and the native SDKs it wraps carry their own WebRTC library: do not add `flutter_webrtc` to the same app.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, the server must be deployed and the app built with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set HOST_PASSCODE to at least 12 characters (see .env.example).` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage |
| `The stream has not started yet.` | The host has not gone live yet |
| `the stage is full` | Send a guest back first; the stage holds three |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the app's requests and of when the app joins again, and of the server: view-only and publishing tokens, raised hands, bringing on stage and sending back, the host passcode, and the store. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [concepts](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/).
