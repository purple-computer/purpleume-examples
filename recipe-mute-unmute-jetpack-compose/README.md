# Mute and camera-off controls in Jetpack Compose

A Jetpack Compose call screen with a microphone button and a camera button, and a tile for everyone that shows a "mic off" badge when they are muted and their initials when their camera is off. A host, who joins with a second passcode, long-presses someone's tile to mute their microphone or camera from the server; that person's app says so and cannot unmute until the host allows it again. The app uses the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`); a token server in `server/` signs the tokens and calls the REST API for the host.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-mute-unmute-jetpack-compose%2Fserver&project-name=recipe-mute-unmute-jetpack-compose&repository-name=recipe-mute-unmute-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20two%20different%20passcodes%20of%20at%20least%2012%20characters%2C%20for%20guests%20and%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`CallViewModel.kt`](app/src/main/kotlin/com/example/muteunmute/CallViewModel.kt) | Joins and publishes; `toggle()` mutes your own track, `hostMute()` asks the server to mute someone else, `refresh()` rebuilds the tiles after each event |
| [`TileState.kt`](app/src/main/kotlin/com/example/muteunmute/TileState.kt) | What a tile and a button show, from the publications' muted state |
| [`MainActivity.kt`](app/src/main/kotlin/com/example/muteunmute/MainActivity.kt) | The join screen and the call: a `LazyVerticalGrid` of tiles, the host's long-press menu, the two buttons |
| [`TokenClient.kt`](app/src/main/kotlin/com/example/muteunmute/TokenClient.kt), [`VideoView.kt`](app/src/main/kotlin/com/example/muteunmute/VideoView.kt) | Asks the token server for a token and calls `/api/mute` for a host; draws a video track in Compose |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, pinned: the SDK `0.1.0-beta.3`, AGP, Compose |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode (guest or host) and signs the token with `@purpleume/server` |
| [`server/lib/mute.js`](server/lib/mute.js) | `POST /api/mute`: checks the host passcode and calls `participants.mute` of the REST API |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Android Studio (or the Android SDK with JDK 17 or later), Node.js 20.6 or later, and a purpleUMe account. The app runs on Android 7.0 (API 24) or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-mute-unmute-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose two different passcodes of at least 12 characters: `CALL_PASSCODE` for guests and `HOST_PASSCODE` for hosts. Then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-mute-unmute-jetpack-compose` folder in Android Studio and run the `app` configuration, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches your computer as `10.0.2.2`, which is the default token server (`http://10.0.2.2:3001`). On a phone over USB:

   ```sh
   adb reverse tcp:3001 tcp:3001
   ./gradlew installDebug -PtokenServer=http://127.0.0.1:3001
   ```

4. Join once with the host passcode and once, on a second emulator or phone, with the guest passcode, in the same room. Use headphones or mute the speakers. On the host's screen, long-press the guest's tile.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-mute-unmute-jetpack-compose/server`, and add `PURPLEUME_API_SECRET`, `CALL_PASSCODE` and `HOST_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with a passcode in the `Authorization` header. With `HOST_PASSCODE` the server makes a `host-...` identity and answers `host: true`; with `CALL_PASSCODE` a `user-...` identity. Both tokens allow the camera and the microphone. The answer carries a seat that the app sends back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant, with the same role.
2. **Your own buttons.** `localParticipant.setMuted(publication, muted)` mutes or unmutes your microphone or camera. A muted track stays published and sends nothing, and the others get `RoomEvent.TrackMuted`. Each button reads its publication (`mutedByPublisher`, `mutedByServer`), so it shows the state whoever changed it. When the app goes to the background the SDK pauses the camera by itself.
3. **The tiles.** The SDK's participants are not Compose state, so the view model collects `room.events` and, after each event, rebuilds a list of `Tile` data classes: for each participant, `getPublication(TrackSource.MICROPHONE)?.muted` gives the badge, and the camera's track while it is not muted gives the video; otherwise the initials. `LazyVerticalGrid` keys the tiles by identity, so a mute redraws one tile. Each tile's `contentDescription` says "microphone off, camera on" for TalkBack.
4. **A host mutes someone.** The host's long press sends `POST /api/mute` with `{ room, identity, source, muted }` and the host passcode. The server checks the passcode and calls `participants.mute(room, identity, { muted, sources: [source] })`. Everyone's tile changes when the room reports `TrackMuted`, not when the request returns.
5. **Being muted by the host.** The muted person's app sees `mutedByServer` on its own publication and says "The host muted your microphone." While it lasts, `setMuted(publication, false)` throws `FORBIDDEN` and changes nothing. A mute from the server holds for that identity and source until the room closes, even across a new publish or a rejoin; only the server lifts it, here with **Allow microphone** in the host's menu (`muted: false`). A track you muted yourself stays muted when the host lifts theirs.

## Before you go live

- **Sign-in and roles.** The two passcodes stand in for your sign-in: anyone who knows the host passcode can mute everyone. Replace them with your own authentication, and keep who is a host of which room in your own records; check it in `server/lib/mute.js`.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  ./gradlew assembleRelease -PtokenServer=https://your-token-server.example.com
  ```

  Only debug builds allow plain `http://` to your computer ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Calls in the background.** Android 9 and later may give a background app silence from the microphone. For calls that go on while people use other apps, start the SDK's `RoomForegroundService`, or mute when the app goes to the background.
- **Keep a record.** `/api/mute` logs who was muted, where and when; store that in your database if your hosts need to see it later.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at http://10.0.2.2:3001` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `-PtokenServer=http://127.0.0.1:3001`, or the deployed address |
| `Token server: wrong passcode` | Enter `CALL_PASSCODE` or `HOST_PASSCODE` of `server/.env` |
| `Token server: set CALL_PASSCODE and HOST_PASSCODE ...` | Fill in both, at least 12 characters each and not the same, and restart the server |
| A long press does nothing | Only a host's app opens the menu: join with `HOST_PASSCODE` (the title says "host") |
| `Token server: only a host can mute people` | The app joined with the guest passcode |
| `Token server: not in the room` | That person left before the request arrived |
| `Allow the camera and the microphone to join.` | Tap **Join** again and allow both, or turn them on in the system settings |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the tile and button state (initials, who holds the mute, a forbidden unmute, the TalkBack text), of the token request and the host's mute request in the app, and the tests of the token server (guest and host passcodes, the seat keeps the role) and of `/api/mute` (only a host, one source of one participant, bad bodies, someone who is not in the room), with the REST client replaced by a fake. `ci.sh` runs both with `assembleDebug`, and builds the server's container when Docker is there.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [REST API](https://purpleume.com/docs/api/).
