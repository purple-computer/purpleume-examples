# A live participant list in Jetpack Compose

A list of who is in the call, under the video: you first, then everyone else in the order they came, each with a microphone and camera state and a connection quality dot. When someone leaves, a line says why: they left, were removed, lost their connection. A `ViewModel` rebuilds the rows from the room after every event of the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) and hands them to a `LazyColumn` as a `StateFlow`; rows are data classes keyed by identity, so Compose redraws only the ones that changed. A small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-list-jetpack-compose%2Fserver&project-name=recipe-participant-list-jetpack-compose&repository-name=recipe-participant-list-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`Roster.kt`](app/src/main/kotlin/com/purpleume/examples/participantlist/Roster.kt) | `Member` (one row, a data class), `orderRoster` (you first, then the order of arrival), `droppedFrom` (who left while reconnecting) and `leftLine` |
| [`CallViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/participantlist/CallViewModel.kt) | Joins the room, rebuilds the rows after every event (`sync`), keeps the leave lines and the videos |
| [`MainActivity.kt`](app/src/main/kotlin/com/purpleume/examples/participantlist/MainActivity.kt) | The join form, the video strip, the `LazyColumn` of members, **Mute / unmute** and **Leave** |
| [`VideoView.kt`](app/src/main/kotlin/com/purpleume/examples/participantlist/VideoView.kt) | A track in an `AndroidView` with the SDK's `TextureViewRenderer`, detached when it leaves the screen |
| [`TokenClient.kt`](app/src/main/kotlin/com/purpleume/examples/participantlist/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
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
   cd purpleume-examples/recipe-participant-list-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-participant-list-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `10.0.2.2:3001`, which is the default. For a phone on USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Allow the camera and the microphone, enter your name and the passcode, and tap **Join**. To have someone to call, run the app on a second emulator with the same room, or join from a browser with the [`quickstart`](../quickstart) example. Use headphones or mute the speakers.

Tap **Mute / unmute** and watch your row change; leave on the other side and a line says so.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-participant-list-jetpack-compose/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`ConnectOptions(getToken = ...)`), so a reconnect stays the same participant.
2. **The starting state.** `Room.connect` returns with `room.remoteParticipants` already filled. The view model syncs from `room.localParticipant` and those participants; `RoomEvent.ParticipantJoined` comes only for people who join later.
3. **One sync after every event.** `room.events` is a `SharedFlow<RoomEvent>`. After each event, `sync` builds a `Member` for every participant from the room's state, and `orderRoster` keeps you first, everyone else in their place, newcomers at the end. The room's map has no order, so the list keeps its own.
4. **Only changed rows redraw.** The rows go out as a `StateFlow<List<Member>>`. `Member` is a data class and `items(members, key = { it.identity })` keys each row by identity, so Compose skips the rows whose value is the same, including after quality changes of someone else.
5. **Microphone and camera.** Each state reads `participant.getPublication(TrackSource.MICROPHONE | CAMERA)`: no publication is `off`, `muted` is `muted`. **Mute / unmute** uses `setMuted`, so the track stays published and the others see `muted`, not `off`.
6. **Joins and leaves.** `RoomEvent.ParticipantLeft` carries a `reason`; `leftLine` turns `left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced` and `room_closed` into a line, with a default for reasons a newer server may add.
7. **Names.** The token carries the name typed at join, and the SDK gives it back as `participant.name`. The identity stays an id (`guest-<uuid>`).
8. **Reconnecting.** On `Reconnecting` the list is greyed out. On `Reconnected` the SDK has caught up with the room; the view model syncs again, and each member that sync dropped gets a "left while you were reconnecting" line.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and put its address in `local.properties` as `tokenServer=https://your-token-server.example` before you build. It ends up in `BuildConfig.TOKEN_SERVER`, in the app; put the address there, never the API key secret or the passcode.
- **Plain HTTP.** Only debug builds allow `http://`, and only to `10.0.2.2`, `127.0.0.1` and `localhost` ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)). Your real server uses `https://`.
- **Names come from the server.** Take the display name from your user's profile on the server instead of the form, so nobody can join as someone else's name.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `local.properties` as in Run it, or deploy the server |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| `Camera: device_permission_denied` | Allow the camera and microphone for the app in the system settings, then join again |
| `requires ... compile against version 36.1` in Gradle | Install Android SDK Platform 36.1 in the SDK Manager |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the roster (the order of arrival, rows updated in place, who a reconnect dropped, the leave lines) and of the app's token request (the body, the seat, the errors), and the tests of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe. `bash ci.sh` runs both, plus a debug build.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
