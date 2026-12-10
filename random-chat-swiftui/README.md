# Random video chat in SwiftUI

A random video chat for iPhone, written in SwiftUI with the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`). After accepting the rules, a visitor taps **Start** and is paired with the next stranger who is waiting. The two see each other and can type to each other; **Next** ends the call and looks for someone else, **Report** removes the other person and keeps them out of matching for a day. Video is moderated. The server in `server/` keeps the queue, signs the connection tokens and receives the moderation webhook; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../random-chat), [Jetpack Compose](../random-chat-jetpack-compose), [Flutter](../random-chat-flutter), [React Native](../random-chat-react-native). The SwiftUI basics are in [`swiftui`](../swiftui).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-chat-swiftui%2Fserver&project-name=random-chat-swiftui-server&repository-name=random-chat-swiftui-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the queue. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the queue in memory.

| File | What it does |
| --- | --- |
| [`App/Sources/ChatModel.swift`](App/Sources/ChatModel.swift) | Looking for someone, joining the room of the match, Next, Report, Stop, and the text chat |
| [`App/Sources/RandomChatApp.swift`](App/Sources/RandomChatApp.swift) | The rules, then the chat screen |
| [`App/Sources/ChatView.swift`](App/Sources/ChatView.swift) | The other person large, you in a corner, the moderation notices, the chat and the buttons |
| [`App/Sources/URLSessionHTTP.swift`](App/Sources/URLSessionHTTP.swift) | The requests to the server, with `URLSession` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `RandomChat.xcodeproj` is committed), the server's address, and the camera and microphone texts |
| [`Core/Sources/RandomChatCore/ChatServer.swift`](Core/Sources/RandomChatCore/ChatServer.swift) | The server's routes: a visitor key, match, token, leave, report |
| [`Core/Sources/RandomChatCore/Words.swift`](Core/Sources/RandomChatCore/Words.swift) | What to say when the other person leaves, when the call ends, and when moderation hides a video |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes, the identity from the visitor key, the token, the report and the webhook |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | The queue, the matches, the bans and the rate limits, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your Mac, Docker, Railway) |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the queue in memory. That is where the app looks for it (`TOKEN_SERVER_URL` in `App/Config.xcconfig`), and the iOS Simulator on the same Mac reaches it there.
3. Open `App/RandomChat.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Choose an iPhone simulator or your iPhone and run.
4. Accept the rules and tap **Start** on two devices. The [Next.js version](../random-chat) cannot be the second visitor: it has its own server and queue. Use headphones or mute the speakers.

The iOS Simulator has no camera: the app joins with the microphone only and shows the other person's video. To send video, run it on an iPhone: set your team under *Signing & Capabilities*, and put an address the phone can reach in `App/Config.xcconfig` (your Mac's address on the same Wi-Fi, such as `http:/$()/192.168.1.20:3001` with `HOST=0.0.0.0 npm run dev`, or your deployed server's `https://` address).

## How it works

1. **Visitors without accounts.** `POST /api/visitor` gives the app a random key, which `ChatServer` (an actor in `Core/`) keeps for the session and sends as `Authorization: Bearer <key>`. The identity in the room is an HMAC of the key, so the other person never sees the key itself.
2. **Matching.** `ChatModel` asks `POST /api/match` once a second in a `Task`; the server pairs the visitor with someone who is waiting. A match is a new room `random-<uuid>` and a token for it, signed with `AccessToken.mint`: camera and microphone, `message: true`, `moderation: true`, valid for ten minutes. A visitor who was reported or flagged in the last 24 hours gets `banned`.
3. **The call.** `Room.connect(token:options:)` joins with `options.messages = true` and `options.tokenProvider` set to `POST /api/token`, then the app publishes the camera and the microphone, each on its own so that one failing (no camera in the Simulator) leaves the other. If nobody arrives within 15 seconds, or the other person leaves (`participantLeft`), the app looks for the next one.
4. **The chat.** Lines go out with `room.sendMessage(text, topic: "chat")` and come in through `room.messages`, an `AsyncStream` of its own. Messages are not stored: they reach the other person only while both are in the room. The box is enabled while `room.messagesState` is `.open` (the model follows `room.$messagesState`).
5. **Report.** `POST /api/report` bans the other person from matching for a day, by identity and by address, and removes them from the room with `ban: true` so their token cannot bring them back.
6. **Moderation.** Flagged video is blurred (action `blur`) or replaced by a placeholder (action `block`) by the SDK's `VideoView`, your own preview included, and the tile says why. With the webhook set up, a `moderation.flagged` event also removes and bans that person the same way as a report.

**Next**, **Report** and **Stop** cancel the `Task` of the current search and call, and start the next one: no answer from an earlier search can land in a later call.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the server (the button above, or Railway), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the server's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The server checks the signature on the raw body with `verifyWebhookRequest` before it reads the event.

## Before you go live

- **Age and rules.** Random video chat with strangers needs an age check and rules that fit where you operate. The toggle in this app is a placeholder for both. App Review asks apps with user-generated content for a way to report and block people, and for a published contact.
- **The server's address.** Deploy `server/`, then put its `https://` address in `App/Config.xcconfig`. `NSAllowsLocalNetworking` in `Info.plist` allows plain `http://` on your Mac and local network only.
- **The test switch.** With `CHAT_AUTOSTART=1` in the launch environment the app skips the rules and taps **Start** by itself, for automated runs. It is compiled into debug builds only.
- **Moderation fail mode.** Choose in the dashboard what happens to video while moderation cannot check it. The chat is not moderated: keep Report, and add your own filter if you need one.
- **Spending limit.** Set a spending limit in the dashboard. Visitors need no account, so anyone with the app can use minutes; the server limits requests per visitor and per address.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://127.0.0.1:3001` | Check that `npm run dev` is running. On an iPhone, `127.0.0.1` is the phone: put your Mac's address or your deployed server in `App/Config.xcconfig` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage; a queue in memory would pair almost nobody there |
| Nobody is found | A second visitor must tap **Start** on the same server |
| `Camera or microphone: device_not_found` | Expected in the iOS Simulator, which has no camera. The other person still sees a placeholder and hears you |
| `Allow the camera and the microphone in Settings ...` | Tap **Open Settings** and allow them |
| The chat box stays disabled | It opens once the other person is in the room and messages are connected; check that the token has `message: true` |
| Xcode cannot resolve `purpleume-ios-sdk` | *File > Packages > Reset Package Caches*. The version is a beta: keep *Exact Version* `0.1.0-beta.4` |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (the app's requests with a fake HTTP client, and its words) and the server's tests: matching, leaving, reports and bans, the rate limits, the token's room, identity and grants, and the webhook's signature check. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with the server's type check and build.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
