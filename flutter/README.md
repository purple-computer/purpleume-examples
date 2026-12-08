# Flutter: a video call on Android and iOS

A Flutter app that joins a video call with the [`purpleume`](https://pub.dev/packages/purpleume) package, and a small Node.js server that signs its connection tokens.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | Joins the room, publishes the camera and microphone, shows everyone's video, mutes and leaves |
| [`server/server.mjs`](server/server.mjs) | Signs connection tokens with `@purpleume/server`, for the emulator and the simulator on your computer only |
| [`android/build.gradle.kts`](android/build.gradle.kts) | Adds the Maven repository of the purpleUMe Android SDK |
| [`ios/Runner/Info.plist`](ios/Runner/Info.plist) | Why the app uses the camera and the microphone |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm start
   ```

3. In another terminal, start the app from the `flutter` folder.

   Android emulator: forward the emulator's port 3001 to your computer first.

   ```sh
   adb reverse tcp:3001 tcp:3001
   flutter run
   ```

   iOS Simulator: it reaches your computer directly.

   ```sh
   flutter run
   ```

4. Tap **Join**. To have someone to call, run the [`quickstart`](../quickstart/) in a browser with a key of the same project: both join the room `quickstart`. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the call without one, with your microphone, and shows the others.

## How it works

1. The app asks the token server for a token. The server signs it with the API key secret, which never leaves the server.
2. On Android the app asks for the camera and microphone permissions; on iOS the system asks the first time the camera starts. The SDK never asks by itself.
3. `Room.connect(token)` joins the room named in the token, then the app publishes the camera and the microphone. The room starts when the first person joins and ends when the last one leaves.
4. `Room` is a `ChangeNotifier`: the grid rebuilds from `room.remoteParticipants` after every event, with one `VideoView` per camera. Received audio plays by itself.
5. **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing, and the others see it as muted. The server can mute your track too, for example a host through the REST API: the app then says so, and unmuting fails with `PurpleumeException` `forbidden` until the server lifts its mute (`mutedByServer`). **Leave** calls `room.disconnect()`.
6. When the room ends, the app shows why. A room closed because the account reached its monthly spending limit ends with the reason `spending_limit`.

## Before you use it in your application

The token server gives a token to anyone who asks, so it listens on your computer only and refuses requests that came through a tunnel or a proxy. The Android emulator reaches it through `adb reverse` and the iOS Simulator directly; a phone cannot. Do not publish this server: anyone who could reach `/token` could join your room under any name, on your bill.

To run on real phones, the app needs its own sign-in and a token endpoint on your real server: check who is signed in, and decide the room and the identity on the server. Then build the app with that address:

```sh
flutter run --dart-define=TOKEN_SERVER=https://api.example.com
```

Debug builds allow plain `http://` to `127.0.0.1` for this server ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.

The package and the native SDKs it wraps carry their own WebRTC library: do not add `flutter_webrtc` to the same app.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Connection refused` on Android | Run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `unauthorized` | Check that `server/.env` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `Camera: device_not_found` | Expected in the iOS Simulator, which has no camera |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
