# Connection quality per participant, in SwiftUI

An iPhone call screen in SwiftUI that answers "is it me or them?". Every tile has the SF Symbol `cellularbars`, filled from the SDK's `participant.connectionQuality`, with a VoiceOver label such as "Connection: poor" and a line that says whose link is weak; your own bars sit next to the room's name. Your tile gets a **Reconnecting** overlay while the SDK restores a dropped connection, a remote video the server holds back for your downlink says so instead of freezing, after 20 seconds of weak quality the app offers to turn your camera off so your voice keeps going, and **Copy log** puts the quality changes of the call on the clipboard for a support ticket. The app uses the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-connection-quality-swiftui%2Fserver&project-name=recipe-connection-quality-swiftui&repository-name=recipe-connection-quality-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/QualityCore/Quality.swift`](Core/Sources/QualityCore/Quality.swift) | Bars, symbol value, VoiceOver label and words for each quality, the 20-second watch on your own weak quality (`PoorWatch`), and the log of changes (`QualityLog`) |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins the room, reads `room.events` on the main actor, and keeps the log, the overlay and the suggestion as `@Published` state |
| [`App/Sources/ContentView.swift`](App/Sources/ContentView.swift) | The join form, the grid of tiles, `QualityBars`, the overlay and the camera suggestion |
| [`Core/Sources/QualityCore/TokenClient.swift`](Core/Sources/QualityCore/TokenClient.swift) | Asks the token server for a token, and again when the SDK reconnects |
| [`App/project.yml`](App/project.yml), [`App/ConnectionQuality.xcodeproj`](App/ConnectionQuality.xcodeproj) | The Xcode project (generated from `project.yml` with XcodeGen): `purpleume-ios-sdk` at exactly 0.1.0-beta.4, `Core/` as a local package, and `TOKEN_SERVER` |
| [`App/Info.plist`](App/Info.plist) | The camera and microphone texts, the `audio` background mode, and the token server's address |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, an iPhone with iOS 17 or later (or the simulator, which has no camera but receives video), Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-connection-quality-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/ConnectionQuality.xcodeproj` in Xcode, choose a simulator or your iPhone, and run. Xcode fetches the SDK on the first build. The simulator reaches the token server on your Mac at `http://127.0.0.1:3001`, the default. On an iPhone, set `TOKEN_SERVER` in `App/project.yml` to your Mac's address on the same Wi-Fi (`http://192.168.1.20:3001`) and run `xcodegen generate`, or change the build setting in Xcode; set your team under **Signing & Capabilities**.
4. Allow the camera and the microphone, enter the passcode, keep the room `quality-demo` and tap **Join**. To have someone to call, run the app on a second device with the same room, or join from a browser with the [`recipe-connection-quality-vanilla`](../recipe-connection-quality-vanilla/) example and the same room. Use headphones or mute the speakers.

To see the bars drop, use the Network Link Conditioner (Settings > Developer on the iPhone) with the "Very Bad Network" profile; to see the overlay, turn on airplane mode for a few seconds and off again.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-connection-quality-swiftui/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`ConnectOptions(tokenProvider:)`), so a reconnect stays the same participant.
2. **Bars read the SDK's state.** `Participant` is an `ObservableObject` and `connectionQuality` is `@Published` (`excellent`, `good`, `poor` or `lost`; `good` until the first measurement). Each tile observes its participant, so a quality change redraws that tile's bars and leaves the `TrackVideoView`s of the others alone. The grid is a `LazyVGrid` keyed by identity.
3. **A symbol, a label and words.** `QualityBars` is `Image(systemName: "cellularbars", variableValue:)` with 0, 1, 2 or 3 bars filled, green or red, and `.accessibilityLabel("Connection: poor")`. The line under the tile says whose link it is: someone else's weak bars say the problem is on their side, your own name the usual causes (weak Wi-Fi, a busy upload, a VPN). Colour is never the only signal.
4. **One case for everyone.** `RoomEvent.connectionQuality(participant:quality:)` says whose quality changed. `CallModel` adds it to the log and, for you, feeds `PoorWatch`. Quality events arrive only on a change, so a one-second `Task` loop calls `check` too. After 20 seconds it shows the suggestion once per weak spell; **Turn camera off** calls `unpublish(source: .camera)` and the microphone stays on.
5. **Network changes.** A switch between Wi-Fi and cellular is an ICE restart inside the SDK. A real drop gives `.reconnecting(attempt:delayMs:)` (the overlay on your tile, with the attempt number) and `.reconnected` (the overlay goes). `.disconnected` returns to the join form with the reason.
6. **Paused video.** When your downlink cannot carry someone's video, the server holds it back and `RemoteTrackPublication.paused` is `true`; the tile says so instead of showing a frozen frame.
7. **For support.** `QualityLog` keeps the last 50 changes with UTC times and identities, no names; **Copy log** writes them to `UIPasteboard`.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and set `TOKEN_SERVER` to its `https://` address for your release build. Put the address there, never the API key secret or the passcode. `NSAllowsLocalNetworking` in `Info.plist` lets debug builds use plain `http://` to your Mac; remove it when you ship.
- **Bars are a summary.** For numbers (round trip, packet loss, bitrates), see the [`recipe-call-stats-swiftui`](../recipe-call-stats-swiftui/) example; send people whose quality stays weak to the [network test](https://purpleume.com/network-test/).
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at ...` | Start `npm run dev` in `server/`. On an iPhone, use your Mac's address in `TOKEN_SERVER` and allow local network access, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| `Camera: device_not_found` | The simulator has no camera. The call goes on: you hear and see the others |
| The bars stay at two | Quality reads `good` until the first measurement; they change within a few seconds of media flowing |
| The overlay does not go away | With the default `ReconnectPolicy` the SDK makes ten attempts and goes on until a minute after the server's resume window, then `.disconnected` returns to the join form |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the quality logic (bars, symbol values and labels, the 20-second watch once per weak spell, the log in UTC), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). `Core/` uses Foundation only, so the Swift tests run on a Mac and on Linux. No request goes to purpleUMe. `ci.sh` runs both, and builds the server's image where Docker is installed. The app's log (subsystem `com.example.purpleume.recipe-connection-quality-swiftui`) shows each quality change and each video subscribed. For a scripted run on the simulator, the launch arguments `-passcode <passcode> -room <room> -autoJoin YES` (with `xcrun simctl launch`) fill the form and join.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
