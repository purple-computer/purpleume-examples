# Anonymous random voice chat with Jetpack Compose

An Android app in Jetpack Compose: tap **Talk**, be paired with a stranger and hear each other's voice. No faces, no names, only a random nickname and colour for each call. **Next** moves on to someone new and **Report** removes the stranger and keeps their phone out of matching for a day. The call keeps going with the screen off, held by the SDK's `RoomForegroundService`. The server in [`server/`](server/) pairs people and mints tokens with `maxResolution: 'audio'`, so the room carries voice only. Built with the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/) (`com.purpleume:rtc`) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

The same use case in other stacks: [Next.js](../random-voice-chat), [Flutter](../random-voice-chat-flutter).

**On the Pro plan, the free allowance and the beta credit cover about 3,300 hours of these calls a month during the beta** (two people, audio rooms are priced as audio), and the free allowance alone about 1,600 hours after it. Audio is not moderated, so nothing is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-voice-chat-jetpack-compose%2Fserver&project-name=random-voice-chat-jetpack-compose-server&repository-name=random-voice-chat-jetpack-compose-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, with an Upstash Redis database for the queue and the bans, and asks for one value: your API key secret. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the server to Railway instead.

| File | What it does |
| --- | --- |
| [`app/.../VoiceViewModel.kt`](app/src/main/kotlin/com/purpleume/examples/voicechat/VoiceViewModel.kt) | Searching once a second, the call, **Mute**, **Next**, **Report**, **Stop**, and what to do when the stranger leaves or a connection drops |
| [`app/.../VoiceScreen.kt`](app/src/main/kotlin/com/purpleume/examples/voicechat/VoiceScreen.kt) | The rules screen (a placeholder for your terms), the call with both nicknames and colours, who is muted, the microphone permission |
| [`app/.../Voice.kt`](app/src/main/kotlin/com/purpleume/examples/voicechat/Voice.kt) | The match, the stranger's colour from the token's metadata, and what to do when the stranger leaves |
| [`app/.../VoiceApi.kt`](app/src/main/kotlin/com/purpleume/examples/voicechat/VoiceApi.kt) | The calls to the server, with the anonymous device id kept in `SharedPreferences` |
| [`app/.../CallNotification.kt`](app/src/main/kotlin/com/purpleume/examples/voicechat/CallNotification.kt) | `RoomForegroundService` with a notification while a call runs |
| [`gradle/libs.versions.toml`](gradle/libs.versions.toml), [`settings.gradle.kts`](settings.gradle.kts) | Every version pinned; the Maven repository of the SDK |
| [`server/lib/voice.mjs`](server/lib/voice.mjs) | `mint()`: a token with `maxResolution: 'audio'`, `sources: ['microphone']` and the nickname as the name; the device id and the identity made from it |
| [`server/lib/routes.mjs`](server/lib/routes.mjs) | Match, leave, a fresh token, and Report with `participants.remove(..., { ban: true })` |
| [`server/lib/nickname.mjs`](server/lib/nickname.mjs) | A nickname and colour made from the identity and the room |
| [`server/lib/memory-store.mjs`](server/lib/memory-store.mjs), [`server/lib/redis-store.mjs`](server/lib/redis-store.mjs) | The queue: in memory on your computer, in Redis when it is deployed |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The routes as Vercel Functions, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The server's container and Railway settings, and the checks of the app and the server |

## Run it

You need Android Studio (or a JDK 17 or later and the Android SDK), two emulators or phones with Android 7.0 or later, Node.js 22 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-voice-chat-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

3. Open the `random-voice-chat-jetpack-compose` folder in Android Studio and run the app on two emulators, or `./gradlew installDebug`. The emulator reaches the server on your computer as `10.0.2.2:3001`, the app's default. On a phone over USB: `adb reverse tcp:3001 tcp:3001` and `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.
4. Accept the rules on both and tap **Talk**. Each asks for the microphone (and, on Android 13 and later, notifications). The two are paired, each under a nickname. Use headphones or mute the speakers if both run on one computer.

On your computer the queue is kept in memory, so it is empty again when the server restarts.

### The server on Vercel or Railway

The Vercel button above creates a project from `random-voice-chat-jetpack-compose/server`, asks for the secret and adds Upstash Redis; the routes answer on `https://<project>.vercel.app/api/...`. On Railway, create a service from this repository with the root directory `random-voice-chat-jetpack-compose/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` in the service's variables, run one instance (or add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`), and give it a public domain. Then build the app with its address:

```sh
./gradlew assembleRelease -PserverUrl=https://your-server.example.com
```

## How it works

1. **An audio room.** `mint()` sets `maxResolution: 'audio'` and `sources: ['microphone']`. The server refuses camera and screen in an audio room, whatever an app tries, and the minutes are priced as audio. The app declares and asks for `RECORD_AUDIO` only (no camera), on the first tap of **Talk**.
2. **Anonymous by design.** The first `/api/match` answers with a random device id; the app keeps it in `SharedPreferences` and sends it as `Authorization: Bearer` from then on. The identity in the room is an HMAC of it, so the stranger cannot act as you, and the token's name is a nickname made from the identity and the room: the same on both screens, different in every call. The colour travels in the token's `metadata`, which the app reads from `participant.metadata`.
3. **Matching.** `VoiceViewModel` asks `/api/match` once a second in `viewModelScope`. The first person waits; the next is paired with them in a new room. In Redis this is one Lua script, so two people arriving at the same moment never end up in a room of three. Two people who just talked are not paired again for five minutes.
4. **Talk.** `Room.connect(context, token, ConnectOptions(getToken = { api.token() }))` joins the new room and `publishMicrophone()` sends your voice; the stranger's voice plays by itself, on the speaker unless a headset is connected (`room.audio`). After every event the view model rebuilds one `VoiceUiState`, and the screen shows **(muted)** next to a nickname whose microphone is muted, so silence is not mistaken for a dropped call.
5. **With the screen off.** While a call runs, the SDK's `RoomForegroundService` is in the foreground with a notification (`microphone` and `mediaPlayback` types in the manifest). Without it, Android 9 and later give a background app silence from the microphone. It is started after the microphone is granted and while the app is on screen, as Android 14 requires, and stopped on Next, Report and Stop.
6. **Next and leaving.** **Next** leaves the room, tells `/api/leave` and searches again. When the stranger leaves (`ParticipantLeft` with `left`), the app searches again by itself. When their network drops (`timeout`), the app shows a note and waits 20 seconds for them to come back; while your own connection drops, the SDK reconnects, asks `/api/token` for a fresh token, and the app says so.
7. **Report.** The app leaves the room and posts `/api/report` with nothing in it: the server already knows who the caller was talking to. It bans that device (and IP address, when known) from matching for a day, then removes them with `participants.remove(room, identity, { ban: true })`. The reported app gets `Disconnected` and shows `The call ended: kicked.`

## Before you go live

This example shows the mechanics. Running a service where strangers talk is your responsibility:

- **Terms and age.** Write terms of use and check your users' age as the law where you operate requires, and as Google Play requires for apps where strangers talk. The rules screen is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **Device bans.** Reinstalling the app gives a new device id; the IP address ban catches part of that. If your users sign in, ban the account instead.
- **Google Play and the foreground service.** Play asks apps with a `microphone` foreground service to declare what it is for. The SDK's screen-share service is removed in the manifest.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of users cannot run up your bill.
- **IP addresses.** On Vercel the caller's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **Release builds** need your signing key. Plain `http://` to your computer works in debug builds only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **The secret.** It stays in the server's environment. Never put it in the app, in `local.properties` or in a Gradle property.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the voice chat server` | Start the server with `npm run dev`. On a phone, use `adb reverse` and `-PserverUrl=http://127.0.0.1:3001`, or deploy the server |
| `Set PURPLEUME_API_SECRET` | Create `server/.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage, and deploy again |
| Always "Looking for someone..." | Nobody else is searching. Run the app on a second emulator or phone |
| `Allow the microphone to talk.` | Allow the microphone for the app in the system settings |
| `You cannot be matched right now.` | You were reported. The ban lasts a day; restart the server to clear it on your computer |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM tests of the app (the device id kept from the first answer and sent from then on, a ban as an answer, the server's errors, an empty `204` for Report, colours from the token's metadata, waiting for a dropped stranger) and of the server (the device id, the audio-only grants and nickname in the token, no token without a match, Report with its ban by device and by address, and the in-memory queue: pairing, Next, leaving, bans and the request limits). No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
