# Video call with Android views (XML layouts)

A video call in an Android app built the classic way: XML layouts with view binding, an `AppCompatActivity`, a `ViewModel` that owns the [purpleUMe](https://purpleume.com/docs/android-sdk/) room, and a `RecyclerView` whose adapter manages the video tiles. The host creates a meeting id with a passcode; everyone who enters it with a name joins the same grid. The server in `server/` makes the meeting ids and the connection tokens; the API key secret never reaches the app. For Jetpack Compose, see [group-video-call-jetpack-compose](../group-video-call-jetpack-compose).

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger calls use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=android-views%2Fserver&project-name=android-views-server&repository-name=android-views-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20of%20at%20least%2012%20characters%20that%20creates%20meetings&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`app/.../CallViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/views/CallViewModel.kt) | Owns the room: joins, publishes the camera and microphone, turns the room into a list of tiles after every event, mute, camera, switch camera |
| [`app/.../CallActivity.kt`](app/src/main/kotlin/com/purpleume/examples/views/CallActivity.kt) | Collects the view model's state with `repeatOnLifecycle`, sets the grid's columns and tile height, the buttons; releases the renderers in `onDestroy` |
| [`app/.../TileAdapter.kt`](app/src/main/kotlin/com/purpleume/examples/views/TileAdapter.kt) | `ListAdapter` with `DiffUtil`: attaches a track to the tile's `TextureViewRenderer`, detaches it when the view is recycled |
| [`app/src/main/res/layout/`](app/src/main/res/layout/) | `activity_main.xml`, `activity_call.xml` and `item_tile.xml` (the SDK's renderer declared in XML) |
| [`app/.../Grid.kt`](app/src/main/kotlin/com/purpleume/examples/views/Grid.kt) | Columns, tile height and the tile's label |
| [`app/.../MeetingApi.kt`](app/src/main/kotlin/com/purpleume/examples/views/MeetingApi.kt), [`app/.../MainActivity.kt`](app/src/main/kotlin/com/purpleume/examples/views/MainActivity.kt) | The server's three routes; the meeting id, your name, the permissions, the host passcode and **New meeting** |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml), [`settings.gradle.kts`](settings.gradle.kts) | Every version pinned; the Maven repository of the SDK |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: the passcode, the name, and the token for the meeting's room |
| [`server/lib/meetings.ts`](server/lib/meetings.ts), [`server/lib/session.ts`](server/lib/session.ts) | Meeting ids (a random part and a MAC of it) and the attendee's signed session |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or a JDK 17 or later and the Android SDK), an emulator or a phone with Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/android-views/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The emulator reaches it as `10.0.2.2:3001`, the app's default.
3. Open the `android-views` folder in Android Studio and run the app, or `./gradlew installDebug`. On a phone over USB: `adb reverse tcp:3001 tcp:3001` and `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.
4. Type the host passcode and tap **New meeting**. The id is filled in and copied; type your name and tap **Join**. Allow the camera and the microphone.
5. Join the same meeting from a second emulator or phone with another name. Use headphones or mute the speakers.

## How it works

1. **The server decides.** `POST /api/meetings` with the passcode makes a meeting id (ten random characters and a MAC of them); `POST /api/meetings/<id>/join` with a name makes a random identity and seals it into a session; `POST /api/meetings/<id>/token` with the session as `Authorization: Bearer` signs a token locally with `AccessToken.mint`: the room `meet-<random part>`, the identity and the name from the server, `sources: ['camera', 'microphone']`, valid for ten minutes. The app never picks a room or an identity.
2. **Permissions first.** `MainActivity` asks for `CAMERA` and `RECORD_AUDIO` with `registerForActivityResult(RequestMultiplePermissions())` before it starts `CallActivity`; the SDK never asks by itself. Without a camera the call goes on with your voice.
3. **The view model owns the room.** `CallViewModel` calls `Room.connect(context, token, ConnectOptions(getToken = ...))` in `viewModelScope`, publishes the camera and the microphone, and collects `room.events`. After every event it rebuilds a list of `Tile` (identity, name, the camera track, whether the microphone is muted) in a `StateFlow`. A rotation recreates the Activity but not the view model, so the call goes on; `onCleared` disconnects when the Activity finishes.
4. **The adapter manages the tiles.** `CallActivity` collects the state with `repeatOnLifecycle(STARTED)` and passes the tiles to `TileAdapter.submitList`. `DiffUtil` keeps a person's tile in place as others come and go. A holder remembers the track it shows: when it is bound to another person it detaches the old track first, and `onViewRecycled` detaches it, so a recycled view never shows two people.
5. **Renderers and the Activity.** A track keeps the renderers attached to it, and the call lives longer than the Activity. `onDestroy` calls `releaseAll()`, which detaches every track and releases every `TextureViewRenderer`, so the old Activity does not stay in memory after a rotation.
6. **The grid.** `GridLayoutManager` with `ceil(sqrt(n))` columns, and a tile height that fits all rows on the screen until they would be lower than half the width of a column; past that the grid scrolls. Each tile shows the name, `(muted)` when the microphone is muted, and the first letter while the camera is off. Your own tile is mirrored.
7. **Mute, camera, leave.** **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing. **Switch** flips the camera. **Leave** finishes the Activity, which clears the view model and disconnects. While the SDK restores a lost connection the status line says `Reconnecting…`.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts. Keep the rule that the server makes the room and the identity.
- **The server's address.** Deploy `server/`, then build the app with its address: `./gradlew assembleRelease -PserverUrl=https://your-server.example.com` (or `server.url=...` in `local.properties`). Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Calls in the background.** Without a foreground service, Android pauses the camera and may silence the microphone when the app is not on screen. For calls that go on in the background, start the SDK's `RoomForegroundService` (see the [Android SDK](https://purpleume.com/docs/android-sdk/) docs).
- **Meeting ids last.** A meeting id stays valid until you change the API key. If ids should expire, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **Release builds** need your signing key. Shrinking with R8 is on; the SDK carries its own rules, including the XML constructor of `TextureViewRenderer`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://10.0.2.2:3001` | Check that `npm run dev` is running. On a phone, use `adb reverse` and `-PserverUrl=http://127.0.0.1:3001`, or deploy the server |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `no such meeting` | The id is incomplete, or it was made with another API key |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| A black tile | The camera is off, or the video is withheld by moderation; the first letter shows while the camera is off |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the grid (columns, tile height, labels) and of the app's requests (a typed id tidied, the session as Bearer, the server's errors), and of the server: meeting ids, the host passcode, the name, the token's room, identity, lifetime and grants, and no token without a session, with a forged or expired one, or with the session of another meeting. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
