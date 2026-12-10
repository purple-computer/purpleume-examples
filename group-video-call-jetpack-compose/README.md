# Group video meeting in Jetpack Compose

A meeting app for Android written with Jetpack Compose and the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`). The host creates a meeting id with a passcode and sends it around; everyone who enters it with a name joins the same grid. A `ViewModel` owns the room and exposes one `StateFlow`; a `LazyVerticalGrid` shows a tile per person and changes its columns as people come and go. **Share screen** shares the whole screen through MediaProjection; the share spans the full row, and on everyone else's phone it takes the whole screen when it starts. A tap on any tile puts it on the whole screen, a second tap goes back. The server in `server/` makes the meeting ids and the connection tokens; the API key secret never reaches the app. It needs no database.

The same use case in other stacks: [Next.js](../group-video-call), [Express](../group-video-call-express), [Angular](../group-video-call-angular), [Flutter](../group-video-call-flutter).

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-jetpack-compose%2Fserver&project-name=group-video-call-jetpack-compose-server&repository-name=group-video-call-jetpack-compose-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20of%20at%20least%2012%20characters%20that%20creates%20meetings&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`app/.../CallViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/CallViewModel.kt) | Joins the meeting, publishes the camera and microphone, turns the room into tiles after every event, mute, camera, switch camera, screen share |
| [`app/.../CallScreen.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/CallScreen.kt) | The `LazyVerticalGrid`, the spotlight, the buttons and the MediaProjection consent |
| [`app/.../VideoTile.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/VideoTile.kt) | A video in Compose: the SDK's `TextureViewRenderer` in `AndroidView`, attached and detached with the composition |
| [`app/.../Layout.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/Layout.kt) | Columns, the order of the tiles and the spotlight |
| [`app/.../MeetingApi.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/MeetingApi.kt), [`app/.../HomeScreen.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/HomeScreen.kt) | The server's three routes; the meeting id, your name, the host passcode and **New meeting** |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml), [`settings.gradle.kts`](settings.gradle.kts) | Every version pinned; the Maven repository of the SDK |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: the passcode, the name, and the token for the meeting's room with camera, microphone and screen |
| [`server/lib/meetings.ts`](server/lib/meetings.ts), [`server/lib/session.ts`](server/lib/session.ts) | Meeting ids (a random part and a MAC of it) and the attendee's signed session |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or a JDK 17 or later and the Android SDK), an emulator or a phone with Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The emulator reaches it as `10.0.2.2:3001`, the app's default.
3. Open the `group-video-call-jetpack-compose` folder in Android Studio and run the app, or `./gradlew installDebug`. On a phone over USB: `adb reverse tcp:3001 tcp:3001` and `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.
4. Type the host passcode and tap **New meeting**. The id is filled in and copied; type your name and tap **Join**. Allow the camera, the microphone and notifications.
5. Join the same meeting from a second emulator or phone with another name. Tap **Share screen** and choose the entire screen; the other phone shows it full screen. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene.

## How it works

1. **Meeting ids without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up id gets `no such meeting`. Capitals and spaces in a typed id do not matter.
2. **Who joins.** `POST /api/meetings/<id>/join` with a name makes a random identity and seals it, with the meeting id and the name, into a session signed by the server. The app keeps it and sends it as `Authorization: Bearer <session>`; it never picks a room or an identity.
3. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and the session, then signs a token locally with `AccessToken.mint`: the room, the identity and the name from the server, `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. The app passes the same request as `getToken`, so the SDK fetches a fresh token when it reconnects.
4. **The view model owns the room.** The home screen asks for `CAMERA`, `RECORD_AUDIO` and, on Android 13 and later, `POST_NOTIFICATIONS` (the screen-share notification); the SDK never asks by itself. `CallViewModel` calls `Room.connect` in `viewModelScope`, publishes the camera and the microphone, and collects `room.events`. After every event it rebuilds the list of tiles from `room.localParticipant` and `room.remoteParticipants`. A rotation keeps the call; leaving the screen calls `room.disconnect()`.
5. **Video in Compose.** `VideoTile` puts the SDK's `TextureViewRenderer` in an `AndroidView`: `update` attaches the tile's track (and detaches the one it showed before), `onRelease` detaches it and releases the renderer when the tile scrolls away or the screen closes. `TextureViewRenderer` draws inside a lazy list without the layering problems of a `SurfaceView`, and blurs a flagged video on Android 12 and later.
6. **The grid.** `ceil(sqrt(n))` columns for `n` cameras ([`Layout.kt`](app/src/main/kotlin/com/purpleume/examples/groupcall/Layout.kt)); a screen share is its own tile spanning the row (`GridItemSpan(maxLineSpan)`). Each tile has the name, `(muted)` when the microphone is muted, and the first letter while the camera is off.
7. **The whole screen.** **Share screen** opens the system's consent dialog (`ScreenShare.createPermissionIntent`), and the result goes to `publishScreen(data)`. The SDK starts its own `mediaProjection` foreground service with a notification and stops it when the share ends, also when it is stopped from the system's notification. The consent is single-use, so every share asks again. When someone else's share arrives (`TrackSubscribed` with source `SCREEN`) and nothing is in the spotlight, it takes the whole screen.
8. **Mute, camera, leave.** **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing. While the server mutes one of your tracks, unmuting fails with `forbidden`. **Switch** flips between the front and back camera. While the SDK restores a lost connection the screen says `Reconnecting...`.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **The server's address.** Deploy `server/`, then build the app with its address: `./gradlew assembleRelease -PserverUrl=https://your-server.example.com` (or `server.url=...` in `local.properties`). Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Google Play and screen share.** Play asks apps that declare a `mediaProjection` foreground service to say what it is for. If you drop screen share, remove the SDK's `ScreenCaptureService` in your manifest as the SDK's README shows, and `screen` from the token's sources.
- **Meeting ids last.** A meeting id stays valid until you change the API key. If ids should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard, so that a leaked passcode or meeting id cannot run up your bill.
- **Release builds** need your signing key. Shrinking with R8 is on; the SDK carries its own rules.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://10.0.2.2:3001` | Check that `npm run dev` is running. On a phone, use `adb reverse` and `-PserverUrl=http://127.0.0.1:3001`, or deploy the server |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `no such meeting` | The id is incomplete, or it was made with another API key |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| **Share screen** does nothing | The consent dialog was dismissed; tap it again. On Android 14 and later choose **Entire screen** |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the grid's columns, the order of the tiles and the spotlight (a second tap, someone leaving, a new screen share) and of the app's requests (a typed id tidied, the session as Bearer, the server's errors), and of the server: meeting ids, the host passcode, the name, the token's room, identity, lifetime and grants with `screen`, and no token without a session, with a forged or expired one, or with the session of another meeting. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
