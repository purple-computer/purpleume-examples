# Audio rooms in SwiftUI

Live audio talks on iPhone and iPad, written with SwiftUI, an `@Observable` model and the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`). A host signs in, opens a talk with a topic and speaks. People see the live talks on the home screen, type a name and listen. A listener raises a hand, the host invites them onto the stage, and they speak until the host moves them back to the audience. The host can mute a speaker and remove or ban a listener. Raised hands, invitations and "back to the audience" travel as [room messages](https://purpleume.com/docs/messages/), so the app never polls and the server stores nothing. The server in `server/` makes the talk ids, the sessions and the tokens; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../audio-rooms-nextjs), [Nuxt](../audio-rooms-nuxt), [Flutter](../audio-rooms-flutter), [Jetpack Compose](../audio-rooms-jetpack-compose). The SwiftUI basics are in [`swiftui`](../swiftui).

**On the Pro plan, the free allowance and the beta credit cover about 330 hours of a talk with 20 people a month during the beta** (audio-only rooms), and the free allowance alone about 165 hours after it. Every listener counts as a participant. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-swiftui%2Fserver&project-name=audio-rooms-swiftui-server&repository-name=audio-rooms-swiftui-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only and asks for two values. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`App/Sources/TalkModel.swift`](App/Sources/TalkModel.swift) | Owns the room: joins as host, speaker or listener, reads `room.events`, `room.messages` and `room.$messagesState`; raise hand, join the stage, mute, the host's actions |
| [`App/Sources/TalkView.swift`](App/Sources/TalkView.swift) | The stage and the audience in a `List`, the invitation card, the microphone permission when a listener goes on the stage |
| [`App/Sources/HomeView.swift`](App/Sources/HomeView.swift) | The live talks with who is on the stage; your name; the host's topic and passcode |
| [`App/Sources/AudioRoomsApp.swift`](App/Sources/AudioRoomsApp.swift), [`App/Sources/URLSessionHTTP.swift`](App/Sources/URLSessionHTTP.swift) | One `TalkModel` per talk; the requests with `URLSession` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `AudioRooms.xcodeproj` is committed), the server's address, the microphone text and the `audio` background mode |
| [`Core/`](Core) | A Swift package without UI or SDK: the server's routes, the role from a participant's metadata, the stage and the audience, the queue of hands, what a `stage` message means. Its tests run with `swift test` on macOS and Linux |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: sign-in, talks, listen, token, invite, audience, mute, remove |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens (`maxResolution: 'audio'`, listeners cannot publish), the `stage` message to one listener, and the REST calls: live talks, mute, remove |
| [`server/lib/talks.ts`](server/lib/talks.ts) | Talk ids and stage invitations, signed by the server |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your Mac, Docker, Railway) |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001, which is where the app looks for it (`SERVER_URL` in `App/Config.xcconfig`). The iOS Simulator on the same Mac reaches it there.
3. Open `App/AudioRooms.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Choose a simulator or your iPhone and run.
4. On the first device, type a topic and the host passcode and tap **Start a talk**. Allow the microphone.
5. On a second simulator or iPhone, type a name, pull to refresh and tap **Listen**. Tap **Raise hand**: the hand appears next to the listener on the host's screen. The host taps **Invite**, the listener taps **Join the stage**, allows the microphone, and both speak. Use headphones or mute the speakers.

On an iPhone, set your team under *Signing & Capabilities* and put an address the phone can reach in `App/Config.xcconfig` (your Mac on the same Wi-Fi with `HOST=0.0.0.0 npm run dev`, or the deployed server's `https://` address).

## How it works

1. **Talk ids without a database.** A talk id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `talk-<random part>`. The host's token carries the topic in its metadata, and `GET /api/talks` lists the live talks from the REST API (`rooms.listAll` and `participants.list`).
2. **Roles in the token.** The server signs three kinds of token with `AccessToken.mint`, all with `maxResolution: 'audio'`: the host and speakers may publish the microphone only; listeners have `publish: false`, so a modified app cannot speak. Every role has the `message` grant. The role travels in the token's metadata, and `roleOf` and `splitStage` in `Core/` split the room into the stage and the audience from it.
3. **The model owns the room.** `AudioRoomsApp` creates one `TalkModel` when you open a talk. It calls `Room.connect(token:options:)` with `options.messages = true`, a `voiceChat` audio session and a `tokenProvider`, and reads three streams of the SDK in their own tasks: `room.events` (people and tracks), `room.messages` and `room.$messagesState`. After every event it rebuilds the stage and the audience; the views only read them. Received audio plays by itself as soon as it is subscribed.
4. **Raised hands are room messages.** **Raise hand** is enabled while `messagesState` is `.open` and sends `room.sendMessage("{\"raised\":true}", topic: "hand", to: ["host"])`. The host's model keeps the queue in the order the hands came (`sentAt`) and drops the hand of anyone who left or went on the stage. Hands are not stored anywhere: whenever the host's messages open, also after a reconnect, the host sends `hand.ask` and listeners with a hand up send it again.
5. **The stage.** **Invite** calls the server, which lifts any mute it holds and sends a signed invitation to that listener only with `rooms.sendMessage(room, { topic: 'stage', payload, to: [identity] })`. A message from the server has no sender (`from == nil`), so the app trusts only those for `stage`. **Join the stage** asks for the microphone with `AVAudioApplication.requestRecordPermission()`, then connects again with the invitation: the token route checks it and gives a speaker token. **To audience** mutes the speaker's microphone with the REST API first, so a modified app cannot keep talking, then sends `{"audience":true}` and the app connects again as a listener.
6. **Moderation by the host.** **Mute** calls `participants.mute` for the microphone: while it holds, `mutedByServer` is set, the speaker's screen says `The host muted your microphone.` and `setMuted(source: .microphone, muted: false)` throws `forbidden`. **Remove** and **Ban** call `participants.remove`; with ban, the same identity cannot join again while its tokens are valid.
7. **With the screen off.** The `audio` background mode in `Info.plist` keeps the talk going while the phone is locked or another app is in front. The SDK sets up the audio session when the room connects.
8. **Reconnecting.** The `tokenProvider` asks the token route again, with the invitation, when the SDK reconnects. An invitation is valid for two minutes: a speaker who reconnects later comes back as a listener, and the host invites them again.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts. With several hosts, give each talk an owner and check it in the host's routes.
- **The server's address.** Deploy `server/`, then put its `https://` address in `App/Config.xcconfig`. `NSAllowsLocalNetworking` in `Info.plist` lets debug runs use plain `http://` on your Mac and local network only.
- **The test switches.** `HomeView` opens a talk as a listener from `TALK_ID`, `CALL_NAME` and `CALL_AUTOJOIN` in the launch environment, for automated runs. It is compiled into debug builds only.
- **Room size.** Every listener is a participant: the Free plan allows 10 per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://127.0.0.1:3001` | Check that `npm run dev` is running. On an iPhone, `127.0.0.1` is the phone: put your Mac's address or the deployed server in `App/Config.xcconfig` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `HOST_PASSCODE` of the server |
| The talk is not on the home screen | Pull to refresh. A talk is live while someone is in its room |
| **Raise hand** stays grey | Messages are still connecting; it turns on within a second or two |
| `The host is not here right now.` | The host left or is reconnecting; raise the hand again when they are back |
| The invitation does not show, or a speaker stays on the stage after **To audience** | A message that arrives while the app's message connection reconnects is missed. Tap **Invite** again; after **To audience** the speaker's microphone stays muted by the server either way |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Xcode cannot resolve `purpleume-ios-sdk` | *File > Packages > Reset Package Caches*. The version is a beta: keep *Exact Version* `0.1.0-beta.4` |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (roles from metadata, the stage and the audience, the queue of hands and who may lower one, `stage` messages accepted only from the server, the requests and the server's errors) and of the server: talk ids, listener tokens without publish, the `message` grant, a speaker token only with this listener's invitation and not after it expired, the invitation and "back to the audience" sent to that listener only, the host's routes refused without the host's session, and the REST calls for mute and remove. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with the server's type check and build.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
