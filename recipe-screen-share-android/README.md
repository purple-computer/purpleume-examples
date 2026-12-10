# Share the screen from an Android app with Jetpack Compose

A Jetpack Compose call screen with a **Share screen** button: it opens Android's consent dialog for screen capture, publishes the phone's screen into a purpleUMe room with the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`), and turns into **Stop sharing**. The SDK runs the capture in its own foreground service of type `mediaProjection`, with a notification, and the button follows when the person stops from the system instead. The others see a video track with the source `screen`. A token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-screen-share-android%2Fserver&project-name=recipe-screen-share-android&repository-name=recipe-screen-share-android&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`CallViewModel.kt`](app/src/main/kotlin/com/example/screenshare/CallViewModel.kt) | Joins with the microphone; `onConsent()` publishes the screen, `stopSharing()` unpublishes it, and `TrackUnpublished` catches a stop from the system |
| [`MainActivity.kt`](app/src/main/kotlin/com/example/screenshare/MainActivity.kt) | The join screen, and the call screen with the consent launcher (`ScreenShare.createPermissionIntent`) |
| [`ShareState.kt`](app/src/main/kotlin/com/example/screenshare/ShareState.kt) | The button's four states and their transitions, and the words for a failed share |
| [`TokenClient.kt`](app/src/main/kotlin/com/example/screenshare/TokenClient.kt), [`VideoView.kt`](app/src/main/kotlin/com/example/screenshare/VideoView.kt) | Asks the token server for a token; draws the others' video in Compose |
| [`AndroidManifest.xml`](app/src/main/AndroidManifest.xml) | `RECORD_AUDIO` and `POST_NOTIFICATIONS`; the screen-share service comes from the SDK's manifest |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned: the SDK `0.1.0-beta.3`, AGP, Compose |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token that allows the `screen` source |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK with JDK 17 or later), Node.js 20.6 or later, and a purpleUMe account. The app runs on Android 7.0 (API 24) or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-screen-share-android/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-screen-share-android` folder in Android Studio and run the `app` configuration, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches your computer as `10.0.2.2`, which is the default token server (`http://10.0.2.2:3001`). On a phone over USB:

   ```sh
   adb reverse tcp:3001 tcp:3001
   ./gradlew installDebug -PtokenServer=http://127.0.0.1:3001
   ```

4. Enter the passcode, keep the room `screen-demo` and tap **Join**. Open the [quickstart](../quickstart/) page in a browser with the same room to watch. Tap **Share screen**, choose to share the entire screen (Android 14 and later also offer a single app), then switch to another app: the browser shows it.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-screen-share-android/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token whose grants allow `screen` and `microphone` (and `camera`, for the others in the room). Without `screen` in the grants, `publishScreen` fails with `FORBIDDEN`.
2. **Consent.** `ScreenShare.createPermissionIntent(context)` is the system dialog "Start recording or casting". The screen launches it with `rememberLauncherForActivityResult(StartActivityForResult())`. The answer's `Intent` is single-use on Android 14 and later, so the app asks again for every share.
3. **Publishing.** `localParticipant.publishScreen(data)` starts the SDK's `ScreenCaptureService` (`foregroundServiceType="mediaProjection"`, declared in the SDK's manifest with its permissions), creates the `MediaProjection` and publishes one video track with the source `screen`. It has to run while the activity is in front: Android does not let a background app start that service. A screen share is always one encoding, scaled to what the room forwards.
4. **The notification.** While sharing, the service shows a notification. On Android 13 and later it is visible only with `POST_NOTIFICATIONS`, which the app asks for with the microphone; capture works either way. `ScreenOptions(notification = ...)` replaces the default one.
5. **Stopping.** **Stop sharing** calls `localParticipant.unpublish(TrackSource.SCREEN)`, which stops the capture and the service. When the person stops from the system's cast chip in the status bar (or Android 15 stops it when the phone locks), the SDK unpublishes the track and emits `RoomEvent.TrackUnpublished`; the view model turns the button back. `ShareState.kt` keeps these steps in one small state machine: `IDLE`, `ASKING`, `STARTING`, `SHARING`.
6. **Audio.** The microphone is published as a separate track. The screen's own sound is not captured in this version of the SDK.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may share in which room (leave `screen` out of the grants for the others).
- **Google Play.** Apps that declare a `mediaProjection` foreground service are asked to justify it in the Play Console. Say what is shared and with whom.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  ./gradlew assembleRelease -PtokenServer=https://your-token-server.example.com
  ```

  Only debug builds allow plain `http://` to your computer ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **What is on the screen.** Notifications and passwords on the screen are shared too. Tell people before they start, or suggest sharing a single app on Android 14 and later.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at http://10.0.2.2:3001` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `-PtokenServer=http://127.0.0.1:3001`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Android did not allow the screen capture.` | The dialog was cancelled, or the share was started from the background. Tap **Share screen** with the app in front |
| `This token does not allow sharing the screen.` | Add `screen` to the token's `sources` in `server/lib/token.js` |
| No notification while sharing | Allow notifications for the app (Android 13 and later) |
| The browser shows a black picture | The shared app protects its window (a banking or video app). Switch to another app |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the share states (consent given or cancelled, stopped from the system, events out of order) and of the token request in the app, and the tests of the token server (the passcode, the seat, the grants with `screen`). `ci.sh` runs both with `assembleDebug`, and builds the server's container when Docker is there.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
