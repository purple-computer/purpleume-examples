# Moderation state on video tiles in Jetpack Compose

An Android call whose tiles say what moderation did to each video: a caption over a blurred video, a card over a blocked one, a small badge for checked, not checked or paused, a status line for your own video, and a list of every moderation event of the call. A `ViewModel` collects the moderation events of the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) and the publications' `moderation` state into a `StateFlow<List<Tile>>`; Compose draws each tile as a `TextureViewRenderer` with the overlay on top. A small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-events-ui-jetpack-compose%2Fserver&project-name=recipe-moderation-events-ui-jetpack-compose&repository-name=recipe-moderation-events-ui-jetpack-compose&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`Moderation.kt`](app/src/main/kotlin/com/purpleume/examples/moderationtiles/Moderation.kt) | `overlayFor`: what a tile shows for each state and action; the flags kept per publication; the words of the event list and the status line |
| [`CallViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/moderationtiles/CallViewModel.kt) | Joins the room, handles `Moderation`, `TrackModerationStatus` and `ModerationStatus`, and rebuilds the tiles after every event |
| [`MainActivity.kt`](app/src/main/kotlin/com/purpleume/examples/moderationtiles/MainActivity.kt) | The join form, the grid of tiles with their caption, card or badge, the status line and the event list |
| [`VideoView.kt`](app/src/main/kotlin/com/purpleume/examples/moderationtiles/VideoView.kt) | A track in an `AndroidView` with the SDK's `TextureViewRenderer` |
| [`TokenClient.kt`](app/src/main/kotlin/com/purpleume/examples/moderationtiles/TokenClient.kt) | Asks the token server for a token, and again when the SDK reconnects |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml) | Every version, exact: `com.purpleume:rtc` 0.1.0-beta.3, AGP 9.2.1, Compose BOM 2024.12.01 |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |

## Run it

You need Android Studio (or JDK 17+ and the Android SDK), an emulator or a phone with Android 7.0 or later, Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once. Turn on video moderation for the project and pick an action per category (`notify`, `blur`, `block` or `disconnect`); see [Moderation](https://purpleume.com/docs/moderation/).
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-events-ui-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open the `recipe-moderation-events-ui-jetpack-compose` folder in Android Studio and run the `app` configuration on an emulator, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   The emulator reaches the token server on your computer at `10.0.2.2:3001`, which is the default. For a phone on USB, run `adb reverse tcp:3001 tcp:3001` and put `tokenServer=http://127.0.0.1:3001` in `local.properties`.

4. Allow the camera and the microphone, enter your name and the passcode, and tap **Join**. Join the same room from a second emulator or from a browser with the [`recipe-moderation-events-ui-vanilla`](../recipe-moderation-events-ui-vanilla) example. With moderation on, each tile shows **Checked** once its video has been analysed.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-moderation-events-ui-jetpack-compose/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **State and verdict.** Every `TrackPublication` has `moderation` (`OFF`, `CLEAR`, `FLAGGED`, `UNAVAILABLE` or `PAUSED`). The category and the action of a flag come only with `RoomEvent.Moderation`, so the view model keeps the last flag per publication sid (`applyModeration`): `FLAGGED` sets it, `CLEAR`, `PAUSED` and `RESUMED` drop it.
2. **What the tile shows.** `overlayFor` turns the state into one of three things. **blur**: the SDK already hides the video, so the tile adds a caption, **Blurred: violence**. **block** and **disconnect**: the server stops the video and the SDK shows black, so the tile adds a card with the person's name and the reason. **notify**, **unavailable** (with fail mode `open`), **paused** and **clear**: the video plays, with a badge under it. Not analysed with fail mode `closed` is a card too, because the server withholds that video.
3. **Blur and the renderer.** The tiles use the SDK's `TextureViewRenderer`: on Android 12 (API 31) and later the SDK blurs it with `RenderEffect`; below that, and on a `SurfaceViewRenderer`, it shows black. The caption is a Compose `Text` on top, so the words stay sharp either way.
4. **The event list.** `RoomEvent.Moderation` (flagged, cleared, paused, resumed, for every participant's tracks, your own included), `RoomEvent.TrackModerationStatus` (one track not analysed, with a reason, or again) and `RoomEvent.ModerationStatus` (moderation down or back for the room; a new `processedIn` is a fail-over) each add a line. The newest 100 are kept.
5. **One rebuild after every event.** `rebuild` makes one `Tile` per camera publication from the room's state, you first, and publishes the list as a `StateFlow`. `Tile` is a data class keyed by publication sid, so Compose redraws only the tiles that changed.
6. **Your own video.** The status line reads `room.moderationStatus.available`, `localParticipant.videoModerated` and `localParticipant.unmoderatedReason` (`remote_not_allowed`, `region_none`): whether your video is analysed right now, and why not when your project asked for it.

## Before you go live

- **Staff records.** What users see is in the SDK; what staff review is on your server. Use the `moderation.flagged` webhook and the incidents of the REST API for that, as in the `moderation-admin` example. `RoomEvent.Moderation.incidentId` is the same id.
- **Before you joined.** A track flagged before you joined is `FLAGGED` without an event, so without a category. The tile then shows **Hidden by moderation** with the name only.
- **Paused moderation.** On the Free plan, moderation pauses when its monthly limit is used up; with fail mode `open` video then plays without being checked, and the tiles say **Not checked by moderation (paused)**. Decide what your app does with unchecked video.
- **What is checked.** Moderation checks video in the categories `sexual`, `violence` and `dangerous`. Audio and chat are not checked.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` and put its address in `local.properties` as `tokenServer=https://your-token-server.example` before you build; never the API key secret or the passcode.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On a phone, use `adb reverse` and `local.properties` as in Run it, or deploy the server |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| **Your video is not checked by moderation** and no badges | Moderation is off for the project; turn it on in the dashboard |
| **Not checked by moderation right now** | That track is not analysed at the moment; the event list shows the reason |
| **Not checked by moderation (paused)** | The account's moderation is paused, for example the Free plan's monthly limit |
| A blurred video is black | Expected below Android 12: the SDK cannot blur a view there and shows black instead |
| `Camera: device_permission_denied` | Allow the camera and microphone for the app in the system settings, then join again |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of `overlayFor` for every state, action and fail mode, of the flags kept per publication, of the event lines and the status line, and of the app's token request, and the tests of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe. `bash ci.sh` runs both, plus a debug build.

More: [documentation](https://purpleume.com/docs/), [Android SDK](https://purpleume.com/docs/android-sdk/), [moderation](https://purpleume.com/docs/moderation/).
