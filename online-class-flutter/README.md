# Online class in Flutter

An online class for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. The teacher starts a class and reads the six-character class code to the students. Students join with the code and their name, watch and hear the teacher, and raise a hand; the teacher allows one to speak, and that student's app joins again with a token that can publish. **Stop** mutes the student at once, **End class** closes the room. The server in `server/` keeps the classes, the hands and who may speak, and signs every token; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../online-class), [Express](../online-class-express), [Laravel](../online-class-laravel). This port leaves out the chat and the screen share of the web version: the Flutter SDK has neither.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=online-class-flutter%2Fserver&project-name=online-class-flutter-server&repository-name=online-class-flutter-server&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20teacher%20passcode%20of%20at%20least%208%20characters.%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the classes. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the classes in memory.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | Join with a class code and a name, or start a class with the passcode |
| [`lib/teacher_page.dart`](lib/teacher_page.dart) | The teacher: the camera, the class code, the students with Allow to speak and Stop, End class |
| [`lib/student_page.dart`](lib/student_page.dart) | The student: watching, raising a hand, joining again when allowed or stopped |
| [`lib/lesson_view.dart`](lib/lesson_view.dart), [`lib/class_logic.dart`](lib/class_logic.dart) | The class's tiles, the order of the students, and when the student's app must join again |
| [`lib/class_api.dart`](lib/class_api.dart) | The server's routes |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes and the tokens: the teacher, a student who may speak, a student who watches |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | Classes, sessions, students, hands and who may speak, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 8 characters as `TEACHER_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the classes in memory. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
3. In another terminal, start the app from the `online-class-flutter` folder:

   ```sh
   flutter run
   ```

4. On one emulator or simulator, type the passcode and tap **Start a class**. On another, type the class code and a name and tap **Join**, then raise a hand; the teacher taps **Allow to speak**. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the class without one, with your microphone, and shows the others.

## How it works

1. **Starting a class.** `POST /api/teacher` compares the passcode in constant time, creates a class with a code like `K7MQ2D` and its own room `class-<uuid>`, and returns a random session id. `POST /api/join` with the code and a name does the same for a student. The app sends the session as `Authorization: Bearer <session>`; the server keeps what it stands for, so the app never picks a room, an identity or a role.
2. **The token.** `POST /api/token` signs a token with `AccessToken.mint` for the class's room, with `moderation: true`, valid for ten minutes. The teacher's token publishes camera and microphone. A student's publishes only while the store says the teacher allows it; otherwise it has `publish: false` and no sources, and the app asks for no permission.
3. **Hands.** `POST /api/hand` raises or lowers the student's hand. The teacher's app asks `GET /api/hands` every 2 seconds and lists the students with hands up first.
4. **Allowing and stopping.** `POST /api/speak` records the teacher's decision and lowers the hand. A token's grants are fixed for its connection, so the student's app, which asks `GET /api/me` every 2 seconds, sees that the decision differs from what its token allows, asks for the camera and microphone permissions when allowed, leaves and joins again with a new token. **Stop** does not wait for that: the server mutes the student's camera and microphone in the room at once through the REST API, and **Allow to speak** lifts it.
5. **Ending.** `POST /api/end` removes the class first, so nobody gets a new token, then closes the room, which disconnects everyone. The class code stops working.

## Before you go live

- **Your sign-in.** The passcode stands in for your teachers' accounts, and the class code lets anyone in. Use your own sign-in for teachers, and for students if classes are not open to all.
- **Children.** If your students are children, follow the law where you operate on their data and their parents' consent.
- **The server's address.** Deploy `server/`, then build the app with its address:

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
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, the server must be deployed and the app built with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set TEACHER_PASSCODE to at least 8 characters (see .env.example).` | Add a passcode of 8 or more characters in the same place |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage |
| `no class with this code` | Check the code; it ends when the teacher taps **End class** |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the app's requests, the order of the students and when the app joins again, and of the server: the teacher passcode, class codes, the token's grants before and after the teacher allows a student, hands, Stop muting through the REST API, ending a class, names, and the store. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [concepts](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/).
