# Fitness class in Flutter

An online fitness class for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. The instructor leads the class large on everyone's screen; members join with a name and see the instructor and each other in a grid below. The instructor mutes all members at once for the talking parts, unmutes them, removes someone, and ends the class. The server in `server/` decides who is the instructor, signs the connection tokens and does the class control through the REST API; the API key secret never reaches the app. It needs no database.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fitness-class%2Fserver&project-name=fitness-class-server&repository-name=fitness-class-server&env=PURPLEUME_API_SECRET,INSTRUCTOR_PASSCODE,MEMBER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20two%20passcodes%20of%20at%20least%2012%20characters%2C%20for%20the%20instructor%20and%20for%20members&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`lib/class_page.dart`](lib/class_page.dart) | Joins the class, publishes the camera and microphone, the instructor large and the members in a grid, the instructor's controls |
| [`lib/layout.dart`](lib/layout.dart) | The instructor first, the grid's columns, and what to say when the class ends |
| [`lib/class_api.dart`](lib/class_api.dart) | The server's routes: join with a passcode, a token, and the instructor's actions |
| [`lib/main.dart`](lib/main.dart) | The class name, your name and the passcode |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: who is the instructor, the token for the class's room, mute, unmute, remove, end |
| [`server/lib/session.ts`](server/lib/session.ts) | The session: the role, the identity and the class, signed by the server |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fitness-class/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose two passcodes of at least 12 characters as `INSTRUCTOR_PASSCODE` and `MEMBER_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
3. In another terminal, start the app from the `fitness-class` folder:

   ```sh
   flutter run
   ```

4. Type a class name (`morning-yoga`), your name and the instructor passcode, and tap **Join**.
5. Join the same class from a second emulator or simulator with the member passcode. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the class without one, with your microphone, and shows the others.

## How it works

1. **Who leads.** `POST /api/join` with the class name, a name and a passcode compares the passcode in constant time. The instructor passcode gives the identity `instructor`; the member passcode a random `member-...` identity. The server seals the role, the identity, the class and the name into a session signed with a key derived from the API key secret, valid for four hours. The app sends it as `Authorization: Bearer <session>` and never picks a room or an identity.
2. **The token.** `POST /api/token` signs a token for the room `fitness-<class>` with `AccessToken.mint`: camera and microphone, `message: false`, `moderation: true`, valid for ten minutes. The app passes the same request as `getToken`, so the SDK fetches a fresh token when it reconnects.
3. **Joining.** The app asks for the camera and microphone permissions, `Room.connect` joins, then the app publishes both. `Room` is a `ChangeNotifier`: the page rebuilds after every event, with the participant whose identity is `instructor` large and the members in a grid.
4. **Class control.** The instructor's buttons call `/api/class/mute-members`, `/api/class/unmute`, `/api/class/remove` and `/api/class/end`. The server checks the session's role, then uses the REST API: it lists the room's participants and mutes each member's microphone, removes a member with `ban: true` so their token cannot bring them back, or closes the room.
5. **On the member's side.** A microphone muted by the server shows as such, and unmuting fails with `forbidden` until the instructor lifts it (`mutedByServer`). A removed member sees that they were removed; when the class ends, everyone sees that it ended.

## Before you go live

- **Your sign-in.** The passcodes stand in for your accounts: your instructors sign in to lead, and your members or ticket holders to join. Keep the rule that the server makes the room, the identity and the role.
- **The server's address.** Deploy `server/` (the Vercel button, or Railway with [`server/railway.json`](server/railway.json)), then build the app with its address:

  ```sh
  flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
  ```

  Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard, so that a leaked passcode cannot run up your bill.
- **Release builds** need your signing key on Android and your team on iOS. The package and the native SDKs it wraps carry their own WebRTC library: do not add `flutter_webrtc` to the same app.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the class server` | Check that `npm run dev` is running. On a phone, the server must be deployed and the app built with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Check the passcodes in `server/.env`; each needs at least 12 characters |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the layout and of the app's requests, and of the server: the passcodes, the session, the token's room, identity and grants, and that only the instructor can mute, remove and end. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
