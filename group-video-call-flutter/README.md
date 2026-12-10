# Group video meeting in Flutter

A meeting app for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. The host creates a meeting id with a passcode and sends it around; everyone who enters it with a name joins the same grid. The grid changes its columns as people come and go, has pages past nine people, and a tap on a tile puts that person large with the others in a strip below. The server in `server/` makes the meeting ids and the connection tokens; the API key secret never reaches the app. It needs no database.

The same use case in other stacks: [Next.js](../group-video-call), [Express](../group-video-call-express), [Angular](../group-video-call-angular), [Laravel](../group-video-call-laravel).

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-flutter%2Fserver&project-name=group-video-call-flutter-server&repository-name=group-video-call-flutter-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20of%20at%20least%2012%20characters%20that%20creates%20meetings&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`lib/call_page.dart`](lib/call_page.dart) | Joins the meeting, publishes the camera and microphone, the grid with pages, tap to spotlight, mute, camera, switch camera, leave |
| [`lib/layout.dart`](lib/layout.dart) | Columns and pages of the grid, and the spotlight |
| [`lib/meeting_api.dart`](lib/meeting_api.dart) | The server's three routes: a new meeting, join with a name, a token |
| [`lib/home_page.dart`](lib/home_page.dart) | The meeting id and your name; the host passcode and **New meeting** |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: the passcode, the name, and the token for the meeting's room |
| [`server/lib/meetings.ts`](server/lib/meetings.ts) | Meeting ids: a random part and a MAC of it, so only this server makes valid ones |
| [`server/lib/session.ts`](server/lib/session.ts) | The attendee's session: the identity and the meeting, signed by the server |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
3. In another terminal, start the app from the `group-video-call-flutter` folder:

   ```sh
   flutter run
   ```

4. Type the host passcode and tap **New meeting**. The id is copied; type your name and tap **Join**.
5. Join the same meeting from a second emulator or simulator with another name. Tap a tile to spotlight that person, tap it again to go back to the grid. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the meeting without one, with your microphone, and shows the others.

## How it works

1. **Meeting ids without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up id gets `no such meeting`. Capitals and spaces in a typed id do not matter.
2. **Who joins.** `POST /api/meetings/<id>/join` with a name makes a random identity and seals it, with the meeting id and the name, into a session signed by the server. The app keeps the session and sends it as `Authorization: Bearer <session>`. The app never picks a room or an identity, and a changed session fails its MAC.
3. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and that the session is for this meeting, then signs a token locally with `AccessToken.mint`: the room, the identity and the name from the server, `sources: ['camera', 'microphone']`, `message: false`, valid for ten minutes. The app passes the same request as `getToken`, so the SDK fetches a fresh token when it reconnects.
4. **Joining.** On Android the app asks for the camera and microphone permissions first; iOS asks the first time the camera starts. The SDK never asks by itself. `Room.connect` joins, then the app publishes the camera and the microphone. The room starts when the first person joins and ends when the last one leaves.
5. **The grid.** `Room` is a `ChangeNotifier`: the page rebuilds from `room.localParticipant` and `room.remoteParticipants` after every event. The grid has `ceil(sqrt(n))` columns and nine tiles per page ([`lib/layout.dart`](lib/layout.dart)). Each tile is a `VideoView` with the name, a microphone icon when muted, and a dot from the participant's `connectionQuality`.
6. **The spotlight.** A tap on a tile shows that person large with everyone else in a horizontal strip; a second tap goes back to the grid. When the spotlighted person leaves, the grid comes back. The spotlight is on your screen only.
7. **Mute, camera, leave.** **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing. While the server mutes one of your tracks, unmuting fails with `forbidden` until the server lifts it. **Leave** closes the page, which calls `room.disconnect()`. While the SDK restores a lost connection the page shows a banner.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **The server's address.** Deploy `server/` (the Vercel button, or Railway with [`server/railway.json`](server/railway.json)), then build the app with its address:

  ```sh
  flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
  ```

  Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Meeting ids last.** A meeting id stays valid until you change the API key: anyone with an old id can join a new meeting in the same room. If ids should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard, so that a leaked passcode or meeting id cannot run up your bill.
- **Release builds** need your signing key on Android and your team on iOS. The package and the native SDKs it wraps carry their own WebRTC library: do not add `flutter_webrtc` to the same app.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the meeting server` | Check that `npm run dev` is running. On a phone, the server must be deployed and the app built with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `no such meeting` | The id is incomplete, or it was made with another API key |
| `This meeting is full for the plan of the account.` | The room is full for your plan. See Room size above |
| `Allow the camera and the microphone` | Allow them for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the grid's columns, pages and spotlight and of the app's requests (the session as Bearer, the server's errors), and of the server: meeting ids (a changed or made-up id names no room), the host passcode, the name, the token's room, identity, lifetime and grants, and no token without a session, with a forged or expired one, or with the session of another meeting. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
