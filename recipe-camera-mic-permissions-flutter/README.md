# Ask for camera and microphone permissions in Flutter

A Flutter screen that stands before a video call and handles every answer to the permission dialogs: it explains and asks, offers to join with the microphone only when the camera is refused, sends the person to the system settings when the system will not ask again, and checks again when they come back. The call joins with a token that allows only what the person allowed, and says so in words when the device has no camera. It uses [`permission_handler`](https://pub.dev/packages/permission_handler) and the [`purpleume`](https://pub.dev/packages/purpleume) package; a token server in `server/` signs the tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-mic-permissions-flutter%2Fserver&project-name=recipe-camera-mic-permissions-flutter&repository-name=recipe-camera-mic-permissions-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/permission_gate.dart`](lib/permission_gate.dart) | `decide()` turns the two statuses into one state for the screen; `PermissionService` checks and asks |
| [`lib/main.dart`](lib/main.dart) | The gate screen (re-checks on resume), and the call, which publishes what was allowed |
| [`lib/token_client.dart`](lib/token_client.dart) | Asks the token server for a token with the allowed sources |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token for the sources asked, `camera` and `microphone` at most |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`ios/Runner/Info.plist`](ios/Runner/Info.plist), [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Why the app uses the camera and the microphone; the Android permissions |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-mic-permissions-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-camera-mic-permissions-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; the app picks the right one.

4. Enter the passcode and tap **Allow camera and microphone**. Try the other answers too: refuse the camera, refuse twice on Android, turn a permission off in the settings while the app is open. The system remembers answers, so start each try from a fresh install (`adb uninstall com.example.camera_mic_permissions`, or delete the app in the simulator).

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-camera-mic-permissions-flutter/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **Two systems, one state.** Android asks twice and then answers `permanentlyDenied` ("Don't allow" twice); iOS asks once and any refusal is `permanentlyDenied`. Before the first question both read `denied`. `decide(camera, microphone, asked:)` maps that to five states: `ask`, `ready`, `microphoneOnly`, `askAgain` and `openSettings`, with `cameraBlocked` when only the settings can turn the camera on.
2. **The gate.** Each state has one line and its buttons: **Allow camera and microphone**, **Ask again**, **Join without camera** with **Allow camera** or **Open settings** (`openAppSettings()`), or **Join**. The purpleUMe SDK never asks by itself: publishing without the permission fails with `devicePermissionDenied`.
3. **Back from the settings.** The screen is a `WidgetsBindingObserver`; on `AppLifecycleState.resumed` it reads the statuses again, without a dialog.
4. **The token follows the answer.** The app sends `sources: ['camera', 'microphone']` or `['microphone']` with the passcode. The server accepts only a non-empty subset of those two and writes it into the token's grants, so a person who refused the camera joins with a token that cannot publish one.
5. **No camera.** `publishCamera()` throws `deviceNotFound` on a device without one (the iOS Simulator, some tablets), `deviceInUse` when another app holds it. The call says so and goes on with the microphone, instead of showing a black tile without a word.
6. **iOS builds.** With Swift Package Manager, `permission_handler` turns on the camera and microphone code from the `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` keys in `Info.plist`. If your app uses CocoaPods, add `PERMISSION_CAMERA=1` and `PERMISSION_MICROPHONE=1` to `GCC_PREPROCESSOR_DEFINITIONS` in the `Podfile`; without them the plugin reports `permanentlyDenied` even after the person allowed access.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  flutter build apk --dart-define=TOKEN_SERVER=https://your-token-server.example.com
  ```

  Debug builds allow plain `http://` to your computer ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Your own words.** The usage strings in `Info.plist` are shown in the iOS dialog. Write what your app does with the camera, in your users' languages.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| The dialog does not appear again | The system remembers the answer. Use **Open settings**, or install the app again |
| `permanentlyDenied` on iOS right after allowing | The app uses CocoaPods without the `PERMISSION_*` macros: see How it works, 6 |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, build with `--dart-define=TOKEN_SERVER=` and the deployed address |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `No camera found on this device.` | Expected in the iOS Simulator and on devices without a camera |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of `decide()` (every pair of statuses that matters: before asking, refused once, refused for good, the microphone only), of the token request in the app, and of the token server (the passcode, the seat, and the sources: both, the microphone only, nothing else). `ci.sh` runs both, with `flutter analyze`.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
