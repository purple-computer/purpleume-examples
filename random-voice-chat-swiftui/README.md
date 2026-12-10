# Anonymous random voice chat with SwiftUI

An iPhone app in SwiftUI: tap **Talk**, be paired with a stranger and hear each other's voice. No faces, no names, only a random nickname and colour for each call. **Next** moves on to someone new and **Report** removes the stranger and keeps their phone out of matching for a day. With the `audio` background mode the call keeps going with the screen locked. The server in [`server/`](server/) pairs people and mints tokens with `maxResolution: 'audio'`, so the room carries voice only. Built with the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

The same use case in other stacks: [Next.js](../random-voice-chat), [Jetpack Compose](../random-voice-chat-jetpack-compose), [Flutter](../random-voice-chat-flutter). The SwiftUI basics are in [`swiftui`](../swiftui).

**On the Pro plan, the free allowance and the beta credit cover about 3,300 hours of these calls a month during the beta** (two people, audio rooms are priced as audio), and the free allowance alone about 1,600 hours after it. Audio is not moderated, so nothing is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-voice-chat-swiftui%2Fserver&project-name=random-voice-chat-swiftui-server&repository-name=random-voice-chat-swiftui-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, with an Upstash Redis database for the queue and the bans, and asks for one value: your API key secret. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the server to Railway instead.

| File | What it does |
| --- | --- |
| [`App/Sources/VoiceModel.swift`](App/Sources/VoiceModel.swift) | Searching once a second, the call, **Mute**, **Next**, **Report**, **Stop**, and what to do when the stranger leaves or a connection drops |
| [`App/Sources/VoiceView.swift`](App/Sources/VoiceView.swift) | The call with both nicknames and colours, and who is muted |
| [`App/Sources/RandomVoiceApp.swift`](App/Sources/RandomVoiceApp.swift) | The rules screen (a placeholder for your terms), then the call |
| [`App/Sources/Platform.swift`](App/Sources/Platform.swift) | HTTP with `URLSession`, and the anonymous device id kept in `UserDefaults` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `RandomVoice.xcodeproj` is committed), the server's address, the microphone text and the `audio` background mode |
| [`Core/Sources/VoiceCore/VoiceAPI.swift`](Core/Sources/VoiceCore/VoiceAPI.swift) | The calls to the server, with the device id from the first answer |
| [`Core/Sources/VoiceCore/Voice.swift`](Core/Sources/VoiceCore/Voice.swift) | The match, the stranger's colour from the token's metadata, and what to do when the stranger leaves |
| [`server/lib/voice.mjs`](server/lib/voice.mjs) | `mint()`: a token with `maxResolution: 'audio'`, `sources: ['microphone']` and the nickname as the name; the device id and the identity made from it |
| [`server/lib/routes.mjs`](server/lib/routes.mjs) | Match, leave, a fresh token, and Report with `participants.remove(..., { ban: true })` |
| [`server/lib/nickname.mjs`](server/lib/nickname.mjs) | A nickname and colour made from the identity and the room |
| [`server/lib/memory-store.mjs`](server/lib/memory-store.mjs), [`server/lib/redis-store.mjs`](server/lib/redis-store.mjs) | The queue: in memory on your Mac, in Redis when it is deployed |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The routes as Vercel Functions, and as a Node server for your Mac and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The server's container and Railway settings, and the checks of the app's logic and the server |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-voice-chat-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001, where the app looks for it (`TOKEN_SERVER_URL` in `App/Config.xcconfig`). The iOS Simulator on the same Mac reaches it there.
3. Open `App/RandomVoice.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Run it on a simulator and on an iPhone, or on two simulators.
4. Accept the rules on both and tap **Talk**. Each asks for the microphone. The two are paired, each under a nickname. Use headphones or mute the speakers if both run on one Mac.

On an iPhone, `127.0.0.1` is the phone itself: set your team under *Signing & Capabilities*, and put an address the phone can reach in `App/Config.xcconfig` (your Mac on the same Wi-Fi, such as `http:/$()/192.168.1.20:3001` with `HOST=0.0.0.0 npm run dev`, or your deployed server's `https://` address). On your Mac the queue is kept in memory, so it is empty again when the server restarts.

### The server on Vercel or Railway

The Vercel button above creates a project from `random-voice-chat-swiftui/server`, asks for the secret and adds Upstash Redis; the routes answer on `https://<project>.vercel.app/api/...`. On Railway, create a service from this repository with the root directory `random-voice-chat-swiftui/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` in the service's variables, run one instance (or add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`), and give it a public domain. Then put its address in `App/Config.xcconfig`.

## How it works

1. **An audio room.** `mint()` sets `maxResolution: 'audio'` and `sources: ['microphone']`. The server refuses camera and screen in an audio room, whatever an app tries, and the minutes are priced as audio. The app has `NSMicrophoneUsageDescription` only and asks with `AVAudioApplication.requestRecordPermission()` on the first tap of **Talk**.
2. **Anonymous by design.** The first `/api/match` answers with a random device id; the app keeps it in `UserDefaults` and sends it as `Authorization: Bearer` from then on. The identity in the room is an HMAC of it, so the stranger cannot act as you, and the token's name is a nickname made from the identity and the room: the same on both screens, different in every call. The colour travels in the token's `metadata`, which the app reads from `participant.metadata`.
3. **Matching.** `VoiceModel` asks `/api/match` once a second in a `Task`. The first person waits; the next is paired with them in a new room. In Redis this is one Lua script, so two people arriving at the same moment never end up in a room of three. Two people who just talked are not paired again for five minutes.
4. **Talk.** `Room.connect(token:options:)` joins the new room with `options.tokenProvider` set to `/api/token` and `AudioOptions(mode: .voiceChat)`, and `publishMicrophone()` sends your voice; the stranger's voice plays by itself, on the speaker unless a headset is connected (`room.audio`). After every event the model rebuilds both sides, and the screen shows **(muted)** next to a nickname whose microphone is muted, so silence is not mistaken for a dropped call.
5. **With the screen locked.** `UIBackgroundModes` = `audio` in `Info.plist` keeps the call running while the phone is locked or another app is in front. The SDK sets up the audio session when the room connects.
6. **Next and leaving.** **Next** leaves the room, tells `/api/leave` and searches again. When the stranger leaves (`participantLeft` with `left`), the app searches again by itself. When their network drops (`timeout`), the app shows a note and waits 20 seconds for them to come back; while your own connection drops, the SDK reconnects, asks `/api/token` for a fresh token, and the app says so.
7. **Report.** The app leaves the room and posts `/api/report` with nothing in it: the server already knows who the caller was talking to. It bans that device (and IP address, when known) from matching for a day, then removes them with `participants.remove(room, identity, { ban: true })`. The reported app gets `disconnected` and shows `The call ended: kicked.`

## Before you go live

This example shows the mechanics. Running a service where strangers talk is your responsibility:

- **Terms and age.** Write terms of use and check your users' age as the law where you operate requires, and as App Review requires for apps where strangers talk (reporting, blocking and a published contact). The rules screen is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **Device bans.** Deleting and reinstalling the app gives a new device id; the IP address ban catches part of that. If your users sign in, ban the account instead.
- **The camera text.** The WebRTC library in the SDK contains camera code. If App Store Connect asks for `NSCameraUsageDescription`, add one that says the app does not turn the camera on.
- **The test switch.** With `VOICE_AUTOSTART=1` in the launch environment the app skips the rules and taps **Talk** by itself, for automated runs. It is compiled into debug builds only.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of users cannot run up your bill.
- **IP addresses.** On Vercel the caller's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secret.** It stays in the server's environment. Never put it in the app or in `Config.xcconfig`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the voice chat server` | Start the server with `npm run dev`. On an iPhone, put your Mac's address or your deployed server in `App/Config.xcconfig` |
| `Set PURPLEUME_API_SECRET` | Create `server/.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage, and deploy again |
| Always "Looking for someone..." | Nobody else is searching. Run the app on a second simulator or phone |
| `Allow the microphone in Settings to talk.` | Tap **Open Settings** and allow the microphone |
| `You cannot be matched right now.` | You were reported. The ban lasts a day; restart the server to clear it on your Mac |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Xcode cannot resolve `purpleume-ios-sdk` | *File > Packages > Reset Package Caches*. The version is a beta: keep *Exact Version* `0.1.0-beta.4` |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (the device id kept from the first answer and sent from then on, a ban as an answer, the server's errors, an empty `204` for Report, colours from the token's metadata, waiting for a dropped stranger) and of the server (the device id, the audio-only grants and nickname in the token, no token without a match, Report with its ban by device and by address, and the in-memory queue: pairing, Next, leaving, bans and the request limits). No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
