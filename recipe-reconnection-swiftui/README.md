# Reconnection in a SwiftUI video call

An iPhone video call in SwiftUI that shows what happens when the network drops: a banner with the attempt number while the SDK reconnects, the video dimmed while `room.state` is `.reconnecting`, a line that says whether the call came back as the same session or a new one, and an end screen that says why the call ended and offers **Rejoin** only where it can work. The token is valid for two minutes, so a reconnection after that gets a fresh one through `ConnectOptions(tokenProvider:)`. The app uses the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reconnection-swiftui%2Fserver&project-name=recipe-reconnection-swiftui&repository-name=recipe-reconnection-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | `Room.connect` with a `tokenProvider` and a `ReconnectPolicy`, and the reconnect events turned into `@Published` state |
| [`Core/Sources/ReconnectCore/Connection.swift`](Core/Sources/ReconnectCore/Connection.swift) | The banner text, the line for a resumed or a new session, and the end screen per reason (`endScreen`) |
| [`App/Sources/ContentView.swift`](App/Sources/ContentView.swift) | The join form with the end of the last call and **Rejoin**, and the call with the banner and the dimmed video |
| [`Core/Sources/ReconnectCore/TokenClient.swift`](Core/Sources/ReconnectCore/TokenClient.swift) | Asks the token server for a token, and again when the SDK needs one |
| [`App/project.yml`](App/project.yml), [`App/Reconnection.xcodeproj`](App/Reconnection.xcodeproj) | The Xcode project (generated from `project.yml` with XcodeGen): `purpleume-ios-sdk` at exactly 0.1.0-beta.4, `Core/` as a local package, and `TOKEN_SERVER` |
| [`App/Info.plist`](App/Info.plist) | The camera and microphone texts, the `audio` background mode, and the token server's address |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token that allows the camera and the microphone, valid for two minutes |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, an iPhone with iOS 17 or later (or the simulator, which has no camera but receives video), Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reconnection-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/Reconnection.xcodeproj` in Xcode, choose a simulator or your iPhone, and run. The simulator reaches the token server on your Mac at `http://127.0.0.1:3001`, the default. On an iPhone, set `TOKEN_SERVER` in `App/project.yml` to your Mac's address on the same Wi-Fi and run `xcodegen generate`, or change the build setting in Xcode; set your team under **Signing & Capabilities**.
4. Enter the passcode, keep the room `reconnect-demo` and tap **Join**. Join the same room from a second device or from a browser with the [`recipe-reconnection-vanilla`](../recipe-reconnection-vanilla/) example.

On an iPhone, turn on airplane mode for a few seconds and off again to see the banner and the resumed line; wait more than a minute to see a new session. Switching between Wi-Fi and cellular resumes the session.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-reconnection-swiftui/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **A short token and `tokenProvider`.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`, valid for two minutes, which is enough to join. A short drop resumes the session without a token. When the SDK needs one again (the session could not be resumed, the token was rejected, the server restarted), it calls the `tokenProvider` closure in `ConnectOptions` and waits up to 10 seconds for it.
2. **The same person.** The answer carries a "seat": the identity and an HMAC of it and the room, which only the server can make. `TokenClient` sends it back, and the server answers with a token for that identity, so the others do not see someone new join. Without a valid seat, nobody can ask for somebody else's identity.
3. **While the SDK retries.** `RoomEvent.reconnecting(attempt:delayMs:)` fires once per attempt. The app shows a banner, "Connection lost. Reconnecting, attempt 2 (after 480 ms)...", and the grid is dimmed while `room.state` (`@Published`) is `.reconnecting`. The `ReconnectPolicy` in `CallModel.swift` writes the defaults out (ten attempts, 300 ms up to 5 s between them) to show where to tune them. At the default of ten attempts the SDK also goes on until a minute after the server's resume window; any other `maxAttempts` stops exactly there.
4. **Back.** `.reconnected(resumed:)` fires. `true`: the same session, participant and track ids unchanged; the others saw nothing. `false`: the SDK joined again as a new session; it published your camera and microphone again, the track ids changed, and the others saw you leave and come back.
5. **Views by track id.** `VideoBox` gives each `TrackVideoView` the `.id` of its track's sid. After a new session the sids change, so SwiftUI drops the old view (its renderer is released) and makes one for the new track.
6. **When it is over.** `.disconnected(reason:error:)` fires once. `endScreen` picks the words: `reconnect_failed` offers **Rejoin** and the network test, `unauthorized` asks to sign in again, `kicked`, `room_closed` and `replaced` explain and offer no Rejoin; `error.reason` adds `banned`, `spending_limit` and `free_allowance_exhausted`. **Rejoin** calls `Room.connect` again: a room object is single-use once disconnected.
7. **Publishing apart from joining.** The camera and microphone are published after `Room.connect` in separate `do`/`catch` blocks. A drop while they are being published shows a line instead of ending a call that the SDK can still bring back.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and set `TOKEN_SERVER` to its `https://` address for your release build. Put the address there, never the API key secret or the passcode. `NSAllowsLocalNetworking` in `Info.plist` lets debug builds use plain `http://` to your Mac; remove it when you ship.
- **The seat.** It is signed with your API key secret and tied to the room. In your application, take the identity from your user id instead, and check on every token request that the user may still be in that room.
- **In the background.** With the `audio` background mode the call goes on with the screen locked. Without it iOS suspends the app, and the SDK resumes or joins afresh when it comes back.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at ...` | Start `npm run dev` in `server/`. On an iPhone, use your Mac's address in `TOKEN_SERVER`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The banner stays and then the end screen says **Could not get back into the call** | The SDK made all its attempts. Check the network, then **Rejoin** |
| **Your access expired** after a long drop | The `tokenProvider` could not get a token: the token server was not reachable, or answered an error |
| `Token server: that seat is not for this room` | The room changed since the first token; join again from the form |
| `Camera: device_not_found` | The simulator has no camera. The call goes on: you hear and see the others |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the reconnection logic (the banner text, the line for a resumed and a new session, the end screen and Rejoin per reason, the server's finer reasons), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the two-minute expiry, the grants). `Core/` uses Foundation only, so the Swift tests run on a Mac and on Linux. No request goes to purpleUMe. `ci.sh` runs both, and builds the server's image where Docker is installed. The app's log (subsystem `com.example.purpleume.recipe-reconnection-swiftui`) shows each attempt and each return. For a scripted run on the simulator, the launch arguments `-passcode <passcode> -room <room> -autoJoin YES` (with `xcrun simctl launch`) fill the form and join.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [reconnection](https://purpleume.com/docs/reconnection/), [server SDKs](https://purpleume.com/docs/server-sdks/).
