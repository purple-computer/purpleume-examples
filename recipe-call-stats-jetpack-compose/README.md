# Call stats (RTT, packet loss, bitrate) in Jetpack Compose

An Android call in Kotlin and Jetpack Compose with a stats panel over the video. While the panel is open, the ViewModel calls `room.getStats()` every two seconds and shows the round trip, the packet loss, the bitrates up and down, the path (`udp`, `tcp` or `relay`), the kind of node and your connection quality, with a sparkline of the last minute. Numbers above a threshold turn red, and **Copy diagnostics** puts a JSON report on the clipboard for a support ticket. The app uses the purpleUMe Android SDK (`com.purpleume:rtc`); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-stats-jetpack-compose%2Fserver&project-name=recipe-call-stats-jetpack-compose&repository-name=recipe-call-stats-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`CallViewModel.kt`](app/src/main/java/com/purpleume/examples/callstats/CallViewModel.kt) | Joins the room; `togglePanel()` runs `room.getStats()` every two seconds while the panel is open |
| [`Stats.kt`](app/src/main/java/com/purpleume/examples/callstats/Stats.kt) | Formatting, the red thresholds, the last minute of samples (`StatsHistory`) and the diagnostics JSON |
| [`MainActivity.kt`](app/src/main/java/com/purpleume/examples/callstats/MainActivity.kt) | The join form, the video, the panel and the sparkline |
| [`VideoTile.kt`](app/src/main/java/com/purpleume/examples/callstats/VideoTile.kt) | A video track in Compose: `AndroidView` around a `SurfaceViewRenderer`, detached and released when it leaves the screen |
| [`TokenClient.kt`](app/src/main/java/com/purpleume/examples/callstats/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned; [`settings.gradle.kts`](settings.gradle.kts) adds the purpleUMe Maven repository |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK and JDK 17 or later), an emulator or phone with Android 7.0 or later, Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-stats-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-call-stats-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `http://10.0.2.2:3001`, the default. On a phone over USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Enter the passcode, keep the room `stats-demo` and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers.

Tap **Stats**. To see the numbers move, open the emulator's **Extended controls > Cellular** and set the network type to GSM.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-call-stats-jetpack-compose/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **Hidden until asked for.** **Stats** starts a coroutine in `viewModelScope` that loops every two seconds; tapping again cancels it and hides the panel.
3. **One summary every two seconds.** Each tick calls `room.getStats()`. It returns `RoomStats` with `rttMs`, `packetLoss` (0 to 1, the worse of sending and receiving), `bitrateUp` and `bitrateDown` in bits per second, `connectionType` (`UDP`, `TCP` or `RELAY`) and a `timestamp`. The SDK has already turned the counters into rates, so the app only formats them. `rttMs` and `packetLoss` are `null` until measured and show a dash.
4. **Next to the numbers.** `room.connectionInfo.via` says which kind of node the call went through (`EDGE`, `CORE` or `HOME`), and `localParticipant.connectionQuality` gives the SDK's summary.
5. **History and thresholds.** `StatsHistory` keeps the last 30 samples, one minute, and the round trips are drawn with a `Canvas`. A number turns red above 300 ms of round trip or 3 % of loss.
6. **Reconnecting.** `getStats()` needs a connected room, so ticks are skipped while `room.state` is not `CONNECTED` and the panel keeps its last values. `Reconnected` clears the history, since rates from before the reconnect would mislead.
7. **Copy diagnostics.** The button writes JSON to the clipboard: the room name and session id, the connection info, your quality and the samples. No media and no participant names.
8. **Closing.** Hiding the panel, leaving, or the end of the room cancels the loop, so `getStats()` never runs on a closed room.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `./gradlew assembleRelease -PtokenServer=https://your-token-server.example`. Put the address there, never the API key secret or the passcode. Debug builds allow plain `http://` to your computer only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **What to send.** The diagnostics hold the room name and session id. If your room names say who is talking to whom, ask before attaching them to a ticket.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `tokenServer` in `local.properties`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| Dashes for round trip and loss | They are `null` until measured: wait a few seconds after joining |
| Receiving stays at 0 kbit/s | Nobody else is publishing yet; join from a second device |
| `Allow the camera and the microphone to join the call.` | Allow both for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the stats logic (formatting and dashes, the thresholds, the last minute, the diagnostics JSON), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). No request goes to purpleUMe. `ci.sh` runs both with a debug build, and builds the server's image where Docker is installed.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
