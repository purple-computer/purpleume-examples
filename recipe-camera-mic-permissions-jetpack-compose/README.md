# Ask for camera and microphone permissions in Jetpack Compose

A Jetpack Compose screen that stands before a video call and handles every answer to the Android permission dialogs: it asks for `CAMERA` and `RECORD_AUDIO`, explains after a refusal, offers to join with the microphone only when the camera is refused, sends the person to the system settings when Android will not ask again, and checks again when they come back. The call joins with a token that allows only what the person allowed, and says so in words when the device has no camera. It uses the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`); a token server in `server/` signs the tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-mic-permissions-jetpack-compose%2Fserver&project-name=recipe-camera-mic-permissions-jetpack-compose&repository-name=recipe-camera-mic-permissions-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`PermissionGate.kt`](app/src/main/kotlin/com/example/cameramicpermissions/PermissionGate.kt) | `answerOf()` and `decide()` turn the system's answers into one state for the screen; `cameraProblem()` words a failed camera |
| [`MainActivity.kt`](app/src/main/kotlin/com/example/cameramicpermissions/MainActivity.kt) | The gate screen (`rememberLauncherForActivityResult`, `LifecycleResumeEffect`) and the call screen |
| [`CallViewModel.kt`](app/src/main/kotlin/com/example/cameramicpermissions/CallViewModel.kt) | Joins with a token for the allowed sources and publishes exactly those |
| [`TokenClient.kt`](app/src/main/kotlin/com/example/cameramicpermissions/TokenClient.kt), [`VideoView.kt`](app/src/main/kotlin/com/example/cameramicpermissions/VideoView.kt) | Asks the token server for a token; draws a video track in Compose |
| [`AndroidManifest.xml`](app/src/main/AndroidManifest.xml) | The two permissions, a camera that is not required, and the SDK's screen-share entries removed |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned: the SDK `0.1.0-beta.3`, AGP, Compose |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token for the sources asked, `camera` and `microphone` at most |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK with JDK 17 or later), Node.js 20.6 or later, and a purpleUMe account. The app runs on Android 7.0 (API 24) or later, in the emulator or on a phone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-mic-permissions-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-camera-mic-permissions-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches your computer as `10.0.2.2`, which is the default token server (`http://10.0.2.2:3001`). On a phone over USB, forward the port and build with your computer as `127.0.0.1`:

   ```sh
   adb reverse tcp:3001 tcp:3001
   ./gradlew installDebug -PtokenServer=http://127.0.0.1:3001
   ```

4. Enter the passcode and tap **Allow camera and microphone**. Try the other answers too: refuse the camera, refuse it twice, turn a permission off in the settings while the app is open. Android remembers answers, so start each try from a fresh install (`adb uninstall com.example.cameramicpermissions`). To have someone in the call, open the [quickstart](../quickstart/) page with the same room, or run the app on a second device.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-camera-mic-permissions-jetpack-compose/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **Four answers.** Android reports granted or not, and `shouldShowRequestPermissionRationale` after one refusal. It has no "refused for good" status: after a second "Don't allow" the dialog stops showing and the rationale flag goes back to false, the same as before the first question. So the app writes down, in `SharedPreferences`, a refusal that came back from the dialog without a rationale to show. `answerOf()` makes `GRANTED`, `NOT_ASKED`, `REFUSED` or `BLOCKED` of that.
2. **One state.** `decide(camera, microphone, hasCamera)` maps the two answers to five states: `ASK`, `READY`, `MICROPHONE_ONLY`, `ASK_AGAIN` and `OPEN_SETTINGS`, with `cameraBlocked` when only the settings can turn the camera on. Without the microphone there is no call. Each state has one line and its buttons: **Allow camera and microphone**, **Ask again**, **Join without camera** with **Allow camera** or **Open settings** (`ACTION_APPLICATION_DETAILS_SETTINGS`), or **Join**.
3. **The SDK never asks.** `publishCamera()` and `publishMicrophone()` without the permission fail with `DEVICE_PERMISSION_DENIED`. The screen asks with `rememberLauncherForActivityResult(RequestMultiplePermissions())`.
4. **Back from the settings.** `LifecycleResumeEffect` reads the answers again on every resume, without a dialog. When a permission was turned off in the settings, Android stops the app's process; the screen starts again in the right state.
5. **The token follows the answer.** The app sends `sources: ["camera", "microphone"]` or `["microphone"]` with the passcode. The server accepts only a non-empty subset of those two and writes it into the token's grants, so a person who refused the camera joins with a token that cannot publish one.
6. **No camera.** The manifest declares the camera as not required, and the app checks `FEATURE_CAMERA_ANY`: on a device without one it asks for the microphone only. If `publishCamera()` still fails (`DEVICE_NOT_FOUND`, or `DEVICE_IN_USE` when another app holds the camera), the call says so and goes on with the microphone.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  ./gradlew assembleRelease -PtokenServer=https://your-token-server.example.com
  ```

  Only debug builds allow plain `http://` to your computer ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Your own words.** Android shows its own dialog text. Put what your app does with the camera on the screen before it, in your users' languages.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| The dialog does not appear again | Android remembers the answer. Use **Open settings**, or install the app again |
| **Open settings** right after the first question | The dialog was closed without an answer: Android reports that like a second refusal, and the app writes it down as one. Install the app again |
| `Cannot reach the token server at http://10.0.2.2:3001` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `-PtokenServer=http://127.0.0.1:3001`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `No camera found on this device.` | Expected on devices without a camera |
| `Could not join: connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of `answerOf()` and `decide()` (before asking, refused once, refused for good, the microphone only, a device without a camera), of `cameraProblem()` and of the token request in the app, and the tests of the token server (the passcode, the seat, and the sources: both, the microphone only, nothing else). `ci.sh` runs both with `assembleDebug`, and builds the server's container when Docker is there.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
