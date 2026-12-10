# Keep an Android call running in the background

A Jetpack Compose call that goes on when you press Home or switch to another app: the others keep hearing and seeing you, an ongoing-call notification brings you back, and its **Leave** action ends the call without opening the app. The room lives in an app-wide `CallHolder`, outside any activity, and the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/)'s `RoomForegroundService` keeps the process, the microphone and the camera going with the foreground-service types `microphone`, `camera` and `mediaPlayback`. A small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-background-android%2Fserver&project-name=recipe-background-android&repository-name=recipe-background-android&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`AndroidManifest.xml`](app/src/main/AndroidManifest.xml) | Declares `RoomForegroundService` with `foregroundServiceType="microphone\|camera\|mediaPlayback"` and the `FOREGROUND_SERVICE_*` permissions, and drops the SDK's screen-share service |
| [`CallHolder.kt`](app/src/main/kotlin/com/purpleume/examples/backgroundcall/CallHolder.kt) | The call outside the UI: joins, starts and stops the service, keeps the notification up to date, logs a line every 15 seconds |
| [`Background.kt`](app/src/main/kotlin/com/purpleume/examples/backgroundcall/Background.kt) | The phases of the call, the permissions to ask for, the service types that apply, and the notification text |
| [`LeaveReceiver.kt`](app/src/main/kotlin/com/purpleume/examples/backgroundcall/LeaveReceiver.kt) | The notification's **Leave** action |
| [`MainActivity.kt`](app/src/main/kotlin/com/purpleume/examples/backgroundcall/MainActivity.kt) | Asks for the permissions, the join form, the videos and **Leave** |
| [`VideoView.kt`](app/src/main/kotlin/com/purpleume/examples/backgroundcall/VideoView.kt) | A track in an `AndroidView`, detached when the activity goes, while the track stays in the call |
| [`TokenClient.kt`](app/src/main/kotlin/com/purpleume/examples/backgroundcall/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, exact: `com.purpleume:rtc` 0.1.0-beta.3, AGP 9.2.1, Compose BOM 2024.12.01 |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |

## Run it

You need Android Studio (or JDK 17+ and the Android SDK), an emulator or a phone with Android 7.0 or later, Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-background-android/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-background-android` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `10.0.2.2:3001`, which is the default. For a phone on USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Allow the camera, the microphone and notifications, enter your name and the passcode, and tap **Join**. Join the same room from a browser with the [`quickstart`](../quickstart) example, then press Home on the phone: the browser keeps getting your video and sound. Pull down the notification shade and tap the call to come back, or **Leave** to hang up.

To watch it from a terminal: `adb logcat -s pue-sample` prints `app in the background, service running true` and then `in call: ...` every 15 seconds.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-background-android/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The room outside the UI.** `CallHolder` is an `object` with a `CoroutineScope` of its own. It connects, publishes the camera and the microphone, and collects `room.events`. The activity only reads its `StateFlow`s, so pressing Home, rotating or the system destroying the activity does not end the call. `VideoView` detaches its renderer when the activity goes; the tracks stay published.
2. **What happens without the service.** When no activity of the app is visible, the SDK pauses camera capture and resumes it when you come back. The connection stays as long as Android keeps the process, but Android 9 and later may give a background app silence from the microphone: the others hear nothing and are not told.
3. **Starting the service.** Right after joining, while the activity is still in front, `RoomForegroundService.start(context, notification, id)` puts the call in the foreground. Android 14 and later refuse to start a `microphone` or `camera` foreground service from the background, and refuse a type whose runtime permission is not granted; the SDK asks only for the types whose permission is granted (`microphone` with `RECORD_AUDIO`, `camera` with `CAMERA`) plus `mediaPlayback` for the others' audio. `serviceTypes` mirrors that rule, and the call screen says what keeps going.
4. **The manifest.** The SDK does not declare `RoomForegroundService`; the app does, with `foregroundServiceType="microphone|camera|mediaPlayback"` and the matching `FOREGROUND_SERVICE_MICROPHONE`, `_CAMERA` and `_MEDIA_PLAYBACK` permissions (Android 14 and later check them). The SDK's screen-share service and its `mediaProjection` permission are removed, because this app does not share the screen and Google Play asks apps that declare it to justify it.
5. **The notification.** It is the service's notification: ongoing, category `call`, a tap opens the app (`launchMode="singleTask"` returns to the same screen) and **Leave** sends a broadcast to `LeaveReceiver`. When someone joins or leaves, `CallHolder` posts it again under the same id; starting the service again from the background would be refused.
6. **Stopping.** `RoomForegroundService.stop(context)` runs whenever the call ends: **Leave** on the screen or in the notification, or `RoomEvent.Disconnected` (removed from the room, the room closed, the connection lost for good).

## Before you go live

- **Permissions first.** Ask for the camera, the microphone and, on Android 13 and later, notifications before the user joins. Without notifications the service still runs, but the user cannot see or tap the notification.
- **Google Play.** Apps that declare `microphone` or `camera` foreground services fill in a declaration in the Play Console saying what they are for. Keep only the types your app uses: an audio-only app drops `camera` from the manifest.
- **Leaving.** Put the end of the call where people look for it: the notification's **Leave** and a button on the screen. A call left running in the background counts minutes until it ends.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` and put its address in `local.properties` as `tokenServer=https://your-token-server.example` before you build; never the API key secret or the passcode.
- **Spending limit.** Set one in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `local.properties` as in Run it, or deploy the server |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| No notification | Allow notifications for the app (Android 13 and later); the call keeps going without it |
| The others hear silence when you leave the app | Allow the microphone, then join again: the service gets the `microphone` type only with the permission |
| `RoomForegroundService could not enter the foreground` in Logcat (tag `purpleume`) | The service was started from the background or without the manifest entry; join from the visible app and check `AndroidManifest.xml` |
| The call stops after a while in the background | Some vendors' battery settings stop apps anyway; let the user exempt the app from battery optimisation |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the phases, the permissions per Android version, the service types per granted permission, the note on the call screen and the notification text, and of the app's token request, and the tests of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe. `bash ci.sh` runs both, plus a debug build.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
