# Text chat in a SwiftUI call

A chat under the video of an iPhone call: everyone in the room types lines, and they arrive for everyone else in the call. `CallModel` connects with `ConnectOptions(messages: true)`, reads the `room.messages` `AsyncStream` on the `chat` topic into a `@Published` array of lines, and sends with `room.sendMessage(_:topic:to:)`; SwiftUI draws the lines in a `List` and follows the newest one. The composer is enabled only while `room.messagesState` is `.open`. Built on the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a small Node.js server in `server/` hands out connection tokens with the `message` grant.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-messages-chat-swiftui%2Fserver&project-name=recipe-messages-chat-swiftui&repository-name=recipe-messages-chat-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins with messages on, reads `room.messages` in a `Task`, and sends with `room.sendMessage` |
| [`Core/Sources/ChatCore/Chat.swift`](Core/Sources/ChatCore/Chat.swift) | `ChatLine`, the draft check (1 to 4096 bytes), the newest 200 lines, sending / sent / not sent, and when the composer is enabled |
| [`App/Sources/ContentView.swift`](App/Sources/ContentView.swift) | The join form, the video strip, the `List` of lines and the composer with a Send key |
| [`Core/Sources/ChatCore/TokenClient.swift`](Core/Sources/ChatCore/TokenClient.swift) | Asks the token server for a token, and again when the SDK reconnects |
| [`App/project.yml`](App/project.yml), [`App/MessagesChat.xcodeproj`](App/MessagesChat.xcodeproj) | The Xcode project (generated from `project.yml` with XcodeGen): `purpleume-ios-sdk` at exactly 0.1.0-beta.4 (messages since 0.1.0-beta.3), `Core/` as a local package, and `TOKEN_SERVER` |
| [`App/Info.plist`](App/Info.plist) | The camera and microphone texts, the `audio` background mode, and the token server's address |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token for the camera, the microphone and messages |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, an iPhone with iOS 17 or later (or the simulator, which has no camera but receives video and chats), Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-messages-chat-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/MessagesChat.xcodeproj` in Xcode, choose a simulator or your iPhone, and run. The simulator reaches the token server on your Mac at `http://127.0.0.1:3001`, the default. On an iPhone, set `TOKEN_SERVER` in `App/project.yml` to your Mac's address on the same Wi-Fi and run `xcodegen generate`, or change the build setting in Xcode; set your team under **Signing & Capabilities**.
4. Enter the passcode, keep the room `chat-demo` and tap **Join**. Join the same room from a second device or from a browser with the [`recipe-messages-chat-vanilla`](../recipe-messages-chat-vanilla/) example, and type.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-messages-chat-swiftui/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The server signs a token with `grants: { ..., message: true }`. Without the grant the participant can read but not send: `localParticipant.permissions.canSendMessages` is `false`, and the composer says so.
2. **Messages on.** `Room.connect(token:options: ConnectOptions(tokenProvider: ..., messages: true))` opens a second WebSocket for messages next to the call. Whatever happens to it, the call goes on.
3. **When to send.** `room.messagesState` is `@Published` (`.off`, `.connecting`, `.open`, `.unavailable`). `Room.connect` does not wait for it, and `sendMessage` throws `notConnected` unless it is `.open`, so the composer follows it and its placeholder says **Connecting the chat...** until then.
4. **Receiving.** A `Task` reads `for await message in room.messages where message.topic == "chat"`. The stream is apart from `room.events`, so a busy chat cannot hold up the call's events. Each message becomes a `ChatLine` with the sender's name (`message.participant?.name`), or **Server** when `from` is `nil` (a message your server sent through the REST API).
5. **Sending.** `send` adds the line as **sending** and awaits `room.sendMessage(text, topic: "chat")`. The result's `recipients` is how many participants the server queued it for; the line becomes sent, or **not sent** when it throws. Your own lines do not come back through `room.messages`.
6. **Drawing.** `ChatLine` is `Identifiable` and a value type, so a new line does not redraw the others. A `ScrollViewReader` scrolls to the newest line when the last id changes. The lines live in the model, which is a `@StateObject` of the app, so they survive the view being rebuilt.

## Before you go live

- **History.** Messages are not stored: they reach whoever has messages open at that moment, and lines sent while the message connection reconnects are missed. Save the conversation through your server if people need it later.
- **What is checked.** Moderation checks video only. Chat text reaches the others as typed; filter it on your side if your app needs that.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room, who may send messages (`message`), and with which identity.
- **The server address.** Deploy `server/` and set `TOKEN_SERVER` to its `https://` address for your release build; never the API key secret or the passcode. `NSAllowsLocalNetworking` in `Info.plist` lets debug builds use plain `http://` to your Mac; remove it when you ship.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at ...` | Start `npm run dev` in `server/`. On an iPhone, use your Mac's address in `TOKEN_SERVER`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The composer stays on **Connecting the chat...** | The message connection is not open yet; it reconnects by itself. Check your network or run the [network test](https://purpleume.com/network-test/) |
| **Your token does not allow sending messages** | The token has `message: false`; see `server/lib/token.js` |
| A line stays **not sent** | The status line shows the error code; connect with `ConnectOptions(logLevel: .debug)` and read the Xcode console |
| Lines from a browser do not show | Send them on the `chat` topic |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the chat logic (the draft check in bytes, the newest lines, the line status, the composer per state, the time), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the `message` grant). `Core/` uses Foundation only, so the Swift tests run on a Mac and on Linux. No request goes to purpleUMe. `ci.sh` runs both, and builds the server's image where Docker is installed. For a scripted run on the simulator, the launch arguments `-passcode <passcode> -room <room> -autoJoin YES -autoSend hello` (with `xcrun simctl launch`) join and send one line once the chat is open.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
