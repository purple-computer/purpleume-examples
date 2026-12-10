# Audio rooms in Jetpack Compose

Live audio talks on Android, written with Jetpack Compose, a `ViewModel` with `StateFlow` and the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`). A host signs in, opens a talk with a topic and speaks. People see the live talks on the home screen, type a name and listen. A listener raises a hand, the host invites them onto the stage, and they speak until the host moves them back to the audience. The host can mute a speaker and remove or ban a listener. Raised hands, invitations and "back to the audience" travel as [room messages](https://purpleume.com/docs/messages/), so the app never polls and the server stores nothing. The server in `server/` makes the talk ids, the sessions and the tokens; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../audio-rooms-nextjs), [Nuxt](../audio-rooms-nuxt), [SvelteKit](../audio-rooms-sveltekit), [Flutter](../audio-rooms-flutter).

**On the Pro plan, the free allowance and the beta credit cover about 330 hours of a talk with 20 people a month during the beta** (audio-only rooms), and the free allowance alone about 165 hours after it. Every listener counts as a participant. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-jetpack-compose%2Fserver&project-name=audio-rooms-jetpack-compose-server&repository-name=audio-rooms-jetpack-compose-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only and asks for two values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`app/.../TalkViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/audiorooms/TalkViewModel.kt) | Owns the room: joins as host, speaker or listener, collects `room.events`, `room.messages` and `room.messagesState` into one `StateFlow`; raise hand, join the stage, mute, the host's actions |
| [`app/.../TalkScreen.kt`](app/src/main/kotlin/com/purpleume/examples/audiorooms/TalkScreen.kt) | The stage and the audience in a `LazyColumn`, the invitation card, the microphone permission when a listener goes on the stage |
| [`app/.../HomeScreen.kt`](app/src/main/kotlin/com/purpleume/examples/audiorooms/HomeScreen.kt) | The live talks with who is on the stage; your name; the host's topic and passcode |
| [`app/.../Stage.kt`](app/src/main/kotlin/com/purpleume/examples/audiorooms/Stage.kt) | The role from a participant's metadata, the stage and the audience, the queue of hands, what a `stage` message means |
| [`app/.../TalksApi.kt`](app/src/main/kotlin/com/purpleume/examples/audiorooms/TalksApi.kt) | The server's routes, with the session as `Authorization: Bearer` |
| [`app/.../CallNotification.kt`](app/src/main/kotlin/com/purpleume/examples/audiorooms/CallNotification.kt) | The SDK's `RoomForegroundService` with a notification, so a talk goes on with the screen off |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml), [`settings.gradle.kts`](settings.gradle.kts) | Every version pinned; the Maven repository of the SDK |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: sign-in, talks, listen, token, invite, audience, mute, remove |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens (`maxResolution: 'audio'`, listeners cannot publish), the `stage` message to one listener, and the REST calls: live talks, mute, remove |
| [`server/lib/talks.ts`](server/lib/talks.ts) | Talk ids and stage invitations, signed by the server |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or a JDK 17 or later and the Android SDK), an emulator or a phone with Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The emulator reaches it as `10.0.2.2:3001`, which is what the app uses by default.
3. Open the `audio-rooms-jetpack-compose` folder in Android Studio and run the app, or from a terminal:

   ```sh
   ./gradlew installDebug
   ```

   On a phone over USB, forward the port and build with the phone's view of it: `adb reverse tcp:3001 tcp:3001`, then `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.
4. On the first device, type a topic and the host passcode and tap **Start a talk**. Allow the microphone.
5. On a second emulator or phone, type a name, tap **Refresh** and **Listen**. Tap **Raise hand**: the hand appears next to the listener on the host's screen. The host taps **Invite**, the listener taps **Join the stage**, allows the microphone, and both speak. Use headphones or mute the speakers.

## How it works

1. **Talk ids without a database.** A talk id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `talk-<random part>`. The host's token carries the topic in its metadata, and `GET /api/talks` lists the live talks from the REST API (`rooms.listAll` and `participants.list`).
2. **Roles in the token.** The server signs three kinds of token with `AccessToken.mint`, all with `maxResolution: 'audio'`: the host and speakers may publish the microphone only; listeners have `publish: false`, so a modified app cannot speak. Every role has the `message` grant. The role travels in the token's metadata, and `Stage.kt` splits the room into the stage and the audience from it.
3. **The view model owns the room.** `TalkViewModel` calls `Room.connect(context, token, ConnectOptions(messages = true, getToken = ...))` in `viewModelScope` and collects three flows of the SDK: `room.events` (people and tracks), `room.messages` and `room.messagesState`. After every event it rebuilds one `TalkUiState`, which the screens collect with `collectAsStateWithLifecycle`. A rotation keeps the call; leaving the screen leaves the talk.
4. **Raised hands are room messages.** **Raise hand** is enabled while `messagesState` is `OPEN` and sends `room.sendMessage("{\"raised\":true}", topic = "hand", to = listOf("host"))`. The host's view model keeps the queue in the order the hands came (`sentAt`) and drops the hand of anyone who left or went on the stage. Hands are not stored anywhere: whenever the host's messages open, also after a reconnect, the host sends `hand.ask` and listeners with a hand up send it again.
5. **The stage.** **Invite** calls the server, which lifts any mute it holds and sends a signed invitation to that listener only with `rooms.sendMessage(room, { topic: 'stage', payload, to: [identity] })`. A message from the server has no sender (`from == null`), so the app trusts only those for `stage`. **Join the stage** asks for the microphone, then connects again with the invitation: the token route checks it and gives a speaker token. **To audience** mutes the speaker's microphone with the REST API first, so a modified app cannot keep talking, then sends `{"audience":true}` and the app connects again as a listener.
6. **Moderation by the host.** **Mute** calls `participants.mute` for the microphone: while it holds, `mutedByServer` is set, the speaker's screen says `The host muted your microphone.` and `setMuted(..., false)` fails with `FORBIDDEN`. **Remove** and **Ban** call `participants.remove`; with ban, the same identity cannot join again while its tokens are valid.
7. **With the screen off.** While the app is in a talk, `RoomForegroundService` of the SDK runs with a notification (types `microphone` and `mediaPlayback` in the manifest). It is started again after a listener goes on the stage, so the microphone type is added once the permission is granted.
8. **Reconnecting.** `getToken` asks the token route again, with the invitation, when the SDK reconnects. An invitation is valid for two minutes: a speaker who reconnects later comes back as a listener, and the host invites them again.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts. With several hosts, give each talk an owner and check it in the host's routes.
- **The server's address.** Deploy `server/`, then build the app with its address: `./gradlew assembleRelease -PserverUrl=https://your-server.example.com` (or `server.url=...` in `local.properties`). Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)); release builds use HTTPS.
- **Release builds** need your signing key. Shrinking with R8 is on; the SDK carries its own rules.
- **Google Play and the foreground service.** Play asks apps with a `microphone` or `mediaPlayback` foreground service to declare what it is for. The screen-share service of the SDK is removed in the manifest, since this app has no screen share.
- **Room size.** Every listener is a participant: the Free plan allows 10 per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://10.0.2.2:3001` | Check that `npm run dev` is running. On a phone, use `adb reverse` and `-PserverUrl=http://127.0.0.1:3001`, or deploy the server |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `HOST_PASSCODE` of the server |
| The talk is not on the home screen | Tap **Refresh**. A talk is live while someone is in its room |
| **Raise hand** stays grey | Messages are still connecting; it turns on within a second or two |
| `The host is not here right now.` | The host left or is reconnecting; raise the hand again when they are back |
| The invitation does not show, or a speaker stays on the stage after **To audience** | A message that arrives while the app's message connection reconnects is missed. Tap **Invite** again; after **To audience** the speaker's microphone stays muted by the server either way |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the app (roles from metadata, the stage and the audience, the queue of hands and who may lower one, `stage` messages accepted only from the server, the requests and the server's errors) and of the server: talk ids, listener tokens without publish, the `message` grant, a speaker token only with this listener's invitation and not after it expired, the invitation and "back to the audience" sent to that listener only, the host's routes refused without the host's session, and the REST calls for mute and remove. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
