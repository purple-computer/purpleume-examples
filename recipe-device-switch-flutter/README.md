# Switch cameras and audio outputs in a Flutter video call

A Flutter call screen with two controls: **Back camera / Front camera** moves your published camera to the other lens, and **Audio** lists where the call plays (earpiece, speaker, wired headset, Bluetooth) and lets you choose. The camera switch is one call of the [`purpleume`](https://pub.dev/packages/purpleume) package; the audio output goes through a small platform channel, with Kotlin on Android and Swift on iOS. A token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-device-switch-flutter%2Fserver&project-name=recipe-device-switch-flutter&repository-name=recipe-device-switch-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | The join screen and the call: `_flip()` switches the camera, `_chooseOutput()` picks the audio output |
| [`lib/audio_route.dart`](lib/audio_route.dart) | The platform channel and `AudioRoutes`, the list of outputs and the one in use |
| [`android/app/src/main/kotlin/com/example/device_switch/MainActivity.kt`](android/app/src/main/kotlin/com/example/device_switch/MainActivity.kt) | Android side of the channel, with `AudioManager` |
| [`ios/Runner/AppDelegate.swift`](ios/Runner/AppDelegate.swift) | iOS side of the channel (`AudioRoutePlugin`), with `AVAudioSession` |
| [`lib/token_client.dart`](lib/token_client.dart) | Asks the token server for a token, and again when the SDK reconnects |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs the token with `@purpleume/server` |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-device-switch-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-device-switch-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; the app picks the right one.

4. Enter the passcode, keep the room `devices-demo` and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers.

The emulator has a front and a back camera with two virtual scenes, so the switch shows. It has one output, the speaker, so the **Audio** button only says where the sound goes; try the list on a phone with a headset.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-device-switch-flutter/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room with a new identity, allowing the camera and the microphone. The answer also carries a seat: the app sends it back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant.
2. **The camera.** `localParticipant.switchCamera()` moves the published camera to the other lens and returns the facing now in use. The publication and its track stay the same, so the others keep the same tile and see the new picture after a moment. On a device with one camera it throws `deviceNotFound`, and the app says so.
3. **The audio output.** While connected, the SDK manages the call audio: the communication mode, audio focus, the echo canceller, and a route (a Bluetooth headset, then a wired one, then the speaker). The platform channel `example.purpleume/audio_route` only reads the outputs and chooses one:
   - Android 12 and later: `AudioManager.availableCommunicationDevices` and `setCommunicationDevice`. Before Android 12, the speaker on or off.
   - iOS: the speaker with `overrideOutputAudioPort(.speaker)`; the receiver or a headset by choosing its microphone with `setPreferredInput`, which the output follows.
4. **Changes from outside.** An event channel reports when a headset connects or disconnects (`AudioDeviceCallback` on Android, `routeChangeNotification` on iOS). The SDK then picks the route again, and the button shows its choice.
5. **The microphone** follows the output: while a headset plays the call, its own microphone is used.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  flutter build apk --dart-define=TOKEN_SERVER=https://your-token-server.example.com
  ```

  Debug builds allow plain `http://` to your computer ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Bluetooth on Android 12 and later.** Choosing a Bluetooth headset can need the `BLUETOOTH_CONNECT` permission on some devices. Add it to the manifest and ask for it if you show the list to people with headsets.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

The package and the native SDKs it wraps carry their own WebRTC library: do not add `flutter_webrtc` to the same app.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, build with `--dart-define=TOKEN_SERVER=` and the deployed address |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `This device has one camera.` | Expected on many tablets; the button stays for devices with two |
| **Audio** shows one output | Only the speaker is connected. Plug in or pair a headset |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the output list (`AudioRoutes.fromMap`: order, unknown names, bad data), of the token request in the app, and of the token server (the passcode, the room and name checks, the seat, and the token's room, identity and grants). `ci.sh` runs both, with `flutter analyze`.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
