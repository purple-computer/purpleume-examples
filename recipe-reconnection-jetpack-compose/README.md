# Reconnection in a Jetpack Compose video call

An Android video call in Kotlin and Jetpack Compose that shows what happens when the network drops: a banner with the attempt number while the SDK reconnects, the video dimmed, a line that says whether the call came back as the same session or a new one, and an end screen that says why the call ended and offers **Rejoin** only where it can work. The token is valid for two minutes, so a reconnection after that gets a fresh one through `getToken`. The app uses the purpleUMe Android SDK (`com.purpleume:rtc`); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reconnection-jetpack-compose%2Fserver&project-name=recipe-reconnection-jetpack-compose&repository-name=recipe-reconnection-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`CallViewModel.kt`](app/src/main/java/com/purpleume/examples/reconnect/CallViewModel.kt) | `Room.connect` with `getToken` and a `ReconnectPolicy`, and `room.state` and the events turned into one `StateFlow` |
| [`Connection.kt`](app/src/main/java/com/purpleume/examples/reconnect/Connection.kt) | The banner text, the line for a resumed or a new session, and the end screen per reason (`endScreenFor`) |
| [`MainActivity.kt`](app/src/main/java/com/purpleume/examples/reconnect/MainActivity.kt) | The join form with the end of the last call and **Rejoin**, and the call with the banner |
| [`VideoTile.kt`](app/src/main/java/com/purpleume/examples/reconnect/VideoTile.kt) | A video track in Compose, keyed by track sid: after a new session the old renderers go away |
| [`TokenClient.kt`](app/src/main/java/com/purpleume/examples/reconnect/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned; [`settings.gradle.kts`](settings.gradle.kts) adds the purpleUMe Maven repository |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token that allows the camera and the microphone, valid for two minutes |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK and JDK 17 or later), an emulator or phone with Android 7.0 or later, Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reconnection-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-reconnection-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `http://10.0.2.2:3001`, the default. On a phone over USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Enter the passcode, keep the room `reconnect-demo` and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers.

To see a reconnection, turn on airplane mode in the emulator for a few seconds and off again. A short drop resumes the same session; when the SDK has to join again as a new session after the first token has expired, it asks your server for a fresh token on the way back.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-reconnection-jetpack-compose/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **A short token and `getToken`.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant. The token is valid for two minutes, which is enough to join. A token is checked when someone joins. A short drop resumes the session; when the SDK needs a token again (the session could not be resumed, the token was rejected, the server restarted) and the first one has expired, it calls `getToken`, passed in `ConnectOptions`, and uses what it returns.
2. **The same person.** The seat is the identity and an HMAC of it and the room, which only the server can make. The server answers with a token for that identity, so the others do not see someone new join. Without a valid seat, nobody can ask for somebody else's identity.
3. **While the SDK retries.** `RoomEvent.Reconnecting` fires once per attempt with `attempt` and `delayMs`. The app shows a banner, "Connection lost. Reconnecting, attempt 2 (after 480 ms)...", and puts a dark layer over the video while `room.state` is `RECONNECTING` (a `SurfaceView` ignores alpha). The `ReconnectPolicy` in `CallViewModel.kt` writes the defaults out (ten attempts, 300 ms up to 5 s between them) to show where to tune them. At the default of ten attempts the SDK also goes on until a minute after the server's resume window, so a network that takes a while to come back still ends in a resumed or a new session; any other `maxAttempts` stops exactly there.
4. **Back.** `RoomEvent.Reconnected` fires with `resumed`. `true`: the same session, participant and track ids unchanged; the others saw nothing. `false`: the SDK joined again as a new session; it published your camera and microphone again, the track ids changed, and the others saw you leave and come back.
5. **Views by track id.** `VideoTile` keys its renderer by the track's sid. After a new session the sids change, so the old renderer is detached and released and a new one shows the new track.
6. **When it is over.** `RoomEvent.Disconnected` fires once with a `reason`. `endScreenFor` picks the words: `RECONNECT_FAILED` offers **Rejoin** and the network test, `UNAUTHORIZED` asks to sign in again, `KICKED`, `ROOM_CLOSED` and `REPLACED` explain and offer no Rejoin, and a room closed for the spending limit says so. **Rejoin** calls `Room.connect` again: a room object is single-use once disconnected.
7. **Publishing apart from joining.** The camera and microphone are published after `Room.connect` in a separate `try`. A drop while they are being published shows a line instead of ending a call that the SDK can still bring back.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `./gradlew assembleRelease -PtokenServer=https://your-token-server.example`. Put the address there, never the API key secret or the passcode. Debug builds allow plain `http://` to your computer only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **The seat.** It is signed with your API key secret and tied to the room. In your application, take the identity from your user id instead, and check on every token request that the user may still be in that room.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `tokenServer` in `local.properties`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The banner stays and then the end screen says `Could not get back into the call` | The SDK made all its attempts. Check the emulator's network, then **Rejoin** |
| `Token server: that seat is not for this room` | The room changed since the first token; join again from the form |
| `Allow the camera and the microphone to join the call.` | Allow both for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the reconnection logic (the banner text, the line for a resumed and a new session, the end screen and Rejoin per reason, the spending limit), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). No request goes to purpleUMe. `ci.sh` runs both with a debug build, and builds the server's image where Docker is installed.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
