# An audio-only voice room in Jetpack Compose

An Android voice room in Kotlin and Jetpack Compose: a list of members with who has the microphone on and who is muted, a **Mute** button, buttons for where the sound goes (Bluetooth, headset, speaker, earpiece) and **Leave**. The token server signs every token with `maxResolution: 'audio'` and the microphone as the only source, so the room carries sound only and its minutes are billed at the audio rate. The app uses the purpleUMe Android SDK (`com.purpleume:rtc`), asks for the microphone permission only, and keeps the call going with the screen off through the SDK's `RoomForegroundService`.

**On the Pro plan, the free allowance and the beta credit cover about 660 hours a month of a ten-person voice room during the beta** (audio only), and the free allowance alone about 330 hours after it. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-audio-only-room-jetpack-compose%2Fserver&project-name=recipe-audio-only-room-jetpack-compose&repository-name=recipe-audio-only-room-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`VoiceRoomViewModel.kt`](app/src/main/java/com/purpleume/examples/voiceroom/VoiceRoomViewModel.kt) | `join()`: connect with `getToken`, publish the microphone, start the foreground service; the room as one `StateFlow` |
| [`MainActivity.kt`](app/src/main/java/com/purpleume/examples/voiceroom/MainActivity.kt) | The join screen (microphone permission) and the voice room in Compose |
| [`Members.kt`](app/src/main/java/com/purpleume/examples/voiceroom/Members.kt) | The member list: state of each microphone, order, the line under the title, the route buttons |
| [`TokenClient.kt`](app/src/main/java/com/purpleume/examples/voiceroom/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
| [`AndroidManifest.xml`](app/src/main/AndroidManifest.xml) | `RECORD_AUDIO`, no camera, and `RoomForegroundService` with the microphone type |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned; [`settings.gradle.kts`](settings.gradle.kts) adds the purpleUMe Maven repository |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs an audio-only token with `@purpleume/server` |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK and JDK 17 or later), an emulator or phone with Android 7.0 or later, Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-audio-only-room-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-audio-only-room-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `http://10.0.2.2:3001`, the default. On a phone over USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Enter the passcode, keep the room `voice-demo` and tap **Join**. Join from a second emulator or phone to have someone to talk to. Use headphones.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-audio-only-room-jetpack-compose/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token with `maxResolution: 'audio'` and `grants.sources: ['microphone']`. The first participant fixes a room's resolution, and a token with another value is refused (`forbidden`, `room_resolution_mismatch`), so every token of these rooms says `audio`. The answer carries a seat that `TokenClient` sends back for a fresh token, so a reconnection stays the same participant.
2. **The permission.** Only `RECORD_AUDIO` (and `POST_NOTIFICATIONS` on Android 13 and later, for the call notification), asked with `RequestMultiplePermissions` before joining. The manifest declares no camera, and removes the SDK's screen-share service.
3. **Joining.** `Room.connect(context, token, ConnectOptions(getToken = { tokens.fetch() }))` and `localParticipant.publishMicrophone()`. A camera would be refused with `FORBIDDEN`: in an `audio` room the SDK refuses video before anything is captured.
4. **The screen off.** Right after joining, while the activity is visible, `RoomForegroundService.start(context, notification)` puts the call in a foreground service with the microphone type, so Android keeps the microphone open with the screen off or another app in front. Leaving and the end of the room call `RoomForegroundService.stop`.
5. **The list.** `VoiceRoomViewModel` collects `room.events` and `room.state` and rebuilds one `StateFlow<VoiceUi>` from `remoteParticipants`; Compose collects it with `collectAsStateWithLifecycle`. Each member's microphone publication gives "Microphone on", "Muted", or "Listening". Received audio plays by itself.
6. **Where the sound goes.** While connected, the room drives `room.audio` (`AudioRouter`): voice-call mode, audio focus, and Bluetooth, then a wired headset, then the speaker. The chips show `availableRoutes` and call `setRoute` to override.
7. **Mute, reconnecting, leaving.** **Mute** calls `setMuted` on your microphone; while the server mutes you, unmuting is refused with `FORBIDDEN` and the app says so. While the SDK reconnects, `room.state` is `RECONNECTING` and the line under the title says so. **Leave** and the back button call `room.disconnect()`. A room closed by a spending limit ends with the reason `spending_limit`, and the app says so.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address: `./gradlew assembleRelease -PtokenServer=https://your-token-server.example`. Put the address there, never the API key secret or the passcode. Debug builds allow plain `http://` to your computer only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **The room outside the activity.** The room lives in the ViewModel, which lasts as long as the activity is not finished. For a voice channel that goes on after the app's task is closed, keep the room in your own service and give its notification Mute and Leave actions.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `tokenServer` in `local.properties`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Allow the microphone to talk in the room.` | Allow the microphone for the app in the system settings |
| `forbidden / room_resolution_mismatch` | A room of the same name is open with video tokens. Use another room name |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the member list (state, order, the line under the title, the route buttons, the spending limit), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors), and of the token server (the passcode, the room and name checks, the seat, and `maxResolution: 'audio'` with the microphone only). `ci.sh` runs both with a debug build, and builds the server's image where Docker is installed.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [concepts: room resolution](https://purpleume.com/docs/concepts/).
