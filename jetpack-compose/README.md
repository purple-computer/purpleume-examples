# Jetpack Compose: a video call on Android

A Kotlin Android app with a Jetpack Compose UI that joins a video call with the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`), and a small Node.js server that signs its connection tokens. Two people type the same room name and see each other; a third and more are laid out in a grid. A `ViewModel` holds the room, so the call stays connected when the phone rotates. The API key secret stays on the server.

The other Compose examples ([random chat](../random-chat-jetpack-compose), [dating call](../dating-call-jetpack-compose), [clinic visits](../telehealth-jetpack-compose)) are built the same way. For the same call in Flutter, see [`flutter`](../flutter).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=jetpack-compose%2Fserver&project-name=jetpack-compose-token-server&repository-name=jetpack-compose-token-server&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`app/src/main/kotlin/com/example/composecall/CallViewModel.kt`](app/src/main/kotlin/com/example/composecall/CallViewModel.kt) | Signs in, gets a token, joins, publishes, and turns the room's events into one `StateFlow` |
| [`app/src/main/kotlin/com/example/composecall/MainActivity.kt`](app/src/main/kotlin/com/example/composecall/MainActivity.kt) | The join screen: passcode, name, room, and the camera and microphone permissions |
| [`app/src/main/kotlin/com/example/composecall/CallScreen.kt`](app/src/main/kotlin/com/example/composecall/CallScreen.kt) | The tiles (the SDK's `TextureViewRenderer` in `AndroidView`), Mute, Video off, Flip and End |
| [`app/src/main/kotlin/com/example/composecall/TokenServer.kt`](app/src/main/kotlin/com/example/composecall/TokenServer.kt) | The two requests to the token server |
| [`app/src/main/kotlin/com/example/composecall/CallLogic.kt`](app/src/main/kotlin/com/example/composecall/CallLogic.kt) | Room names, the order of the tiles, and what to say when the call ends |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml), [`settings.gradle.kts`](settings.gradle.kts) | The exact versions, and the Maven repository of the Android SDK |
| [`server/lib/app.ts`](server/lib/app.ts) | `POST /api/sign-in` and `POST /api/token`: the passcode, the session, and the token |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or JDK 17 or later and the Android SDK) with an emulator running Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The emulator reaches it as `10.0.2.2:3001`, which is what the app uses unless you say otherwise.
3. Open the `jetpack-compose` folder in Android Studio and run the `app` configuration, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

4. Type the passcode, your name and a room name, and tap **Join**. Do the same on a second emulator or phone with the same room name. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. On a phone connected with USB, forward the port and build with that address:

```sh
adb reverse tcp:3001 tcp:3001
./gradlew installDebug -PtokenServer=http://127.0.0.1:3001
```

## How it works

1. **Sign-in.** `POST /api/sign-in` checks the passcode, which stands in for your sign-in, makes an identity `u-<uuid>` and seals it with the name into a session signed by the server. The app keeps the session in the `ViewModel` and sends it as `Authorization: Bearer <session>`.
2. **The token.** `POST /api/token { room }` answers with a token for that room, signed locally with `AccessToken.mint`: the identity and the name from the session, camera and microphone, `message: false`, valid for ten minutes. The room starts when the first person joins and ends when the last one leaves.
3. **Permissions.** **Join** asks for `CAMERA` and `RECORD_AUDIO` with `rememberLauncherForActivityResult`. The SDK never shows a permission dialog; the app publishes what was allowed.
4. **Joining.** `CallViewModel` calls `Room.connect(context, token, ConnectOptions(getToken = ...))` in `viewModelScope`, then `publishCamera()` and `publishMicrophone()`. With `getToken` the SDK asks the server again when it reconnects after the token expired.
5. **State.** The `ViewModel` collects `room.events` and rebuilds an immutable `CallUiState` after every event; the screen reads it with `collectAsStateWithLifecycle`. Tiles are keyed by identity, and whoever was there first stays first.
6. **Video.** Each tile wraps the SDK's `TextureViewRenderer` in `AndroidView`: `track.attach(renderer)` in `factory`, `track.detach(renderer)` and `renderer.release()` in `onRelease`, so a rotation does not leave the old activity attached to the track. Received audio plays by itself.
7. **Buttons.** **Mute** and **Video off** call `setMuted`: the track stays published and sends nothing. While the server mutes your track (a host through the REST API), unmuting fails with `FORBIDDEN` and the app says so. **Flip** calls `switchCamera()`, **End** calls `room.disconnect()`.

When the app goes to the background the SDK pauses the camera by itself. The call keeps the microphone only while the system lets a background app record; see "Background behaviour" in the SDK's README for `RoomForegroundService`.

## Before you go live

- **Your sign-in.** Replace the passcode with your accounts, and decide on the server who may join which room. The app sends a room name; the identity comes from the session.
- **The server's address.** Deploy `server/`, then build the app with its address, in `local.properties` (`tokenServer=https://your-server.example.com`) or on the command line (`-PtokenServer=...`). Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)); release builds use `https://`.
- **Screen sharing.** This app does not share the screen, so its manifest removes the SDK's `ScreenCaptureService` and `FOREGROUND_SERVICE_MEDIA_PROJECTION`, which Google Play would ask you to justify. Keep them if you add `publishScreen`.
- **App size.** The WebRTC library adds about 10 to 12 MB per ABI. Ship an app bundle or ABI splits.
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at http://10.0.2.2:3001` | Check that `npm run dev` is running. On a phone, run `adb reverse tcp:3001 tcp:3001` and build with `-PtokenServer=http://127.0.0.1:3001` |
| `wrong passcode` | Type the `CALL_PASSCODE` of `server/.env` |
| `Set CALL_PASSCODE to at least 12 characters` | Put a passcode of 12 or more characters in `server/.env` and restart |
| `unauthorized` | Check that the secret in `server/.env` is complete and that the key has not been revoked |
| `Allow the camera and the microphone ...` | Allow them for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |
| `requires ... compile against version 36.1 or later` | Install the Android 17 (API 37) SDK platform: the app compiles against it |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM unit tests of the app (the requests to the token server, room names, the order of the tiles, what the app says when a call ends) and the server's tests (the passcode, the session, the token's room, identity, lifetime and grants). No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
