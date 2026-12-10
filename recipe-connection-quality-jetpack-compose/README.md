# Connection quality per participant, in Jetpack Compose

An Android call screen in Kotlin and Jetpack Compose that answers "is it me or them?". Every tile has three signal bars from the SDK's `RoomEvent.ConnectionQualityChanged`, with a line that says whose link is weak; your own bars sit next to the room's name. Your tile gets a **Reconnecting** overlay while the SDK restores a dropped connection, after 20 seconds of weak quality the app offers to turn your camera off so your voice keeps going, and **Copy log** puts the quality changes of the call on the clipboard for a support ticket. The app uses the purpleUMe Android SDK (`com.purpleume:rtc`); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-connection-quality-jetpack-compose%2Fserver&project-name=recipe-connection-quality-jetpack-compose&repository-name=recipe-connection-quality-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`Quality.kt`](app/src/main/java/com/purpleume/examples/quality/Quality.kt) | Bars and words for each quality, the 20-second watch on your own weak quality (`PoorWatch`), and the log of changes (`QualityLog`) |
| [`CallViewModel.kt`](app/src/main/java/com/purpleume/examples/quality/CallViewModel.kt) | Joins the room, handles the events, and turns the room into one `StateFlow` of tiles |
| [`MainActivity.kt`](app/src/main/java/com/purpleume/examples/quality/MainActivity.kt) | The join form, the grid of tiles, the bars, the overlay and the camera suggestion |
| [`VideoTile.kt`](app/src/main/java/com/purpleume/examples/quality/VideoTile.kt) | A video track in Compose: `AndroidView` around a `SurfaceViewRenderer`, detached and released when it leaves the screen |
| [`TokenClient.kt`](app/src/main/java/com/purpleume/examples/quality/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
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
   cd purpleume-examples/recipe-connection-quality-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-connection-quality-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `http://10.0.2.2:3001`, the default. On a phone over USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Enter the passcode, keep the room `quality-demo` and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers.

To see the bars drop, open the emulator's **Extended controls > Cellular** and set the network type to GSM or the signal strength to poor; to see the overlay, turn on airplane mode in the emulator for a few seconds and off again.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-connection-quality-jetpack-compose/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **One handler for everyone.** `ConnectionQualityChanged` says whose quality changed (`EXCELLENT`, `GOOD`, `POOR` or `LOST`). The ViewModel rebuilds the tiles from `participant.connectionQuality`, which reads `GOOD` until the first measurement.
3. **Bars on top of the video.** Each tile is a `Box`: the `VideoTile` at the bottom, the bars drawn with a `Canvas` in the corner. The grid is a `LazyVerticalGrid` keyed by identity, so a quality change recomposes the bars and leaves the renderers alone.
4. **Whose link.** The line under someone else's weak bars says their link is the weak one, not yours; your own weak bars name the usual causes (weak Wi-Fi, a busy upload, a VPN).
5. **Staying weak.** `PoorWatch` counts how long your own quality has been `POOR` or `LOST`. Quality events arrive only on a change, so a one-second loop calls `check` too. After 20 seconds it shows the suggestion once per weak spell; **Turn camera off** calls `unpublish(TrackSource.CAMERA)` and the microphone stays on. **Camera on** publishes it again.
6. **Network changes.** A switch between Wi-Fi and cellular is an ICE restart inside the SDK. A real drop gives `Reconnecting` (the overlay on your tile, with the attempt number) and `Reconnected` (the overlay goes); `getToken` in `ConnectOptions` lets the SDK fetch a fresh token for it. `Disconnected` returns to the join form with the reason.
7. **For support.** `QualityLog` keeps the last 50 changes with UTC times and identities, no names; **Copy log** writes them to the clipboard.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway), then build the app with its address: `./gradlew assembleRelease -PtokenServer=https://your-token-server.example`. Put the address there, never the API key secret or the passcode. Debug builds allow plain `http://` to your computer only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Bars are a summary.** For numbers (round trip, packet loss, bitrates), see the [`recipe-call-stats-jetpack-compose`](../recipe-call-stats-jetpack-compose/) example; send people whose quality stays weak to the [network test](https://purpleume.com/network-test/).
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `tokenServer` in `local.properties`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The bars stay at two | Quality reads `GOOD` until the first measurement; they change within a few seconds of media flowing |
| The overlay does not go away | With the default `ReconnectPolicy` the SDK makes ten attempts and goes on until a minute after the server's resume window, then `Disconnected` returns to the join form |
| `Allow the camera and the microphone to join the call.` | Allow both for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the quality logic (bars, words, the 20-second watch once per weak spell, the log), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). No request goes to purpleUMe. `ci.sh` runs both with a debug build, and builds the server's image where Docker is installed.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
