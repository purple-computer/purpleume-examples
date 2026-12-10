# Switch cameras and audio outputs in a Jetpack Compose video call

A Jetpack Compose call screen with two controls: **Back camera / Front camera** moves your published camera to the other lens, and **Audio** lists where the call plays (earpiece, speaker, wired headset, Bluetooth) and lets you choose. Both are calls of the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`): `localParticipant.switchCamera()` and the room's `AudioRouter`, which does the `AudioManager` work. A token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-device-switch-jetpack-compose%2Fserver&project-name=recipe-device-switch-jetpack-compose&repository-name=recipe-device-switch-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`CallViewModel.kt`](app/src/main/kotlin/com/example/deviceswitch/CallViewModel.kt) | Joins and publishes; `flipCamera()` switches the lens, `chooseOutput()` picks the audio output |
| [`MainActivity.kt`](app/src/main/kotlin/com/example/deviceswitch/MainActivity.kt) | The join screen and the call screen, with the camera button and the **Audio** menu (`collectAsState` on the router's flows) |
| [`DeviceChoices.kt`](app/src/main/kotlin/com/example/deviceswitch/DeviceChoices.kt) | The menu's order and labels, the camera button's label, and the words for a failed switch |
| [`TokenClient.kt`](app/src/main/kotlin/com/example/deviceswitch/TokenClient.kt), [`VideoView.kt`](app/src/main/kotlin/com/example/deviceswitch/VideoView.kt) | Asks the token server for a token, and again when the SDK reconnects; draws a video track in Compose |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned: the SDK `0.1.0-beta.3`, AGP, Compose |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs the token with `@purpleume/server` |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK with JDK 17 or later), Node.js 20.6 or later, and a purpleUMe account. The app runs on Android 7.0 (API 24) or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-device-switch-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-device-switch-jetpack-compose` folder in Android Studio and run the `app` configuration, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches your computer as `10.0.2.2`, which is the default token server (`http://10.0.2.2:3001`). On a phone over USB:

   ```sh
   adb reverse tcp:3001 tcp:3001
   ./gradlew installDebug -PtokenServer=http://127.0.0.1:3001
   ```

4. Enter the passcode, keep the room `devices-demo` and tap **Join**. To have someone to call, open the [quickstart](../quickstart/) page with the same room, or run the app on a second device. Use headphones or mute the speakers.

The emulator has a front and a back camera with two virtual scenes, so the switch shows. It has one output, the speaker, so the **Audio** menu has one line; try it on a phone with a headset.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-device-switch-jetpack-compose/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room with a new identity, allowing the camera and the microphone. The answer also carries a seat: the app sends it back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant.
2. **The camera.** `localParticipant.switchCamera()` moves the published camera to the next lens and returns the facing now in use (`CameraFacing.FRONT` or `BACK`). The publication and its track stay the same, so the others keep the same tile and see the new picture after a moment. The self-view is mirrored for the front camera only. On a device with one camera it throws `DEVICE_NOT_FOUND`, and the app says so.
3. **The audio output.** While connected, the room drives an `AudioRouter` (`room.audio`): `MODE_IN_COMMUNICATION` (which turns on the echo canceller), audio focus, and a route. Without a choice it plays on a Bluetooth headset, else a wired one, else the speaker. `audio.availableRoutes` and `audio.route` are `StateFlow`s; the **Audio** button collects them with `collectAsState`, so the label and the menu follow a headset being plugged in or taken off. Choosing a line calls `audio.setRoute(route)`, which uses `setCommunicationDevice` on Android 12 and later; **Automatic** calls `setRoute(null)`. Everything is restored when the call ends.
4. **The microphone** follows the output: while a headset plays the call, its own microphone is used. There is no separate microphone choice on Android.
5. **What Android uses.** On every route change the app logs `AudioManager.communicationDevice` next to the SDK's route (`adb logcat -s RecipeDeviceSwitch`), so you can see the two agree on your phone.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  ./gradlew assembleRelease -PtokenServer=https://your-token-server.example.com
  ```

  Only debug builds allow plain `http://` to your computer ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Bluetooth on Android 12 and later.** Choosing a Bluetooth headset can need the `BLUETOOTH_CONNECT` permission on some devices. Add it to the manifest and ask for it if you show the list to people with headsets.
- **Phone-call behaviour.** The default route without a headset is the speaker, for video calls. For an audio call held to the ear, connect with `ConnectOptions(audio = AudioOptions(defaultRoute = AudioRoute.EARPIECE))`.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at http://10.0.2.2:3001` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `-PtokenServer=http://127.0.0.1:3001`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `This device has one camera only.` | Expected on devices with one camera |
| The **Audio** menu has the speaker only | Expected in the emulator. On a phone, connect a headset; it appears in the menu by itself |
| Bluetooth is listed but the sound stays on the phone | See Bluetooth under Before you go live |
| `Allow the camera and the microphone to join.` | Tap **Join** again and allow both, or turn them on in the system settings |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the menu (the order, the line in use, a headset taken off), of the camera button and its errors, and of the token request in the app, and the tests of the token server (the passcode, the seat, the room and the name). `ci.sh` runs both with `assembleDebug`, and builds the server's container when Docker is there.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
