# Call stats (RTT, packet loss, bitrate) in SwiftUI

An iPhone call in SwiftUI with a call quality sheet. While the sheet is open, its `.task` calls `room.stats()` every two seconds and shows the round trip, the packet loss, the bitrates up and down, the path (`udp`, `tcp` or `relay`), the kind of node and your connection quality, with a Swift Charts line of the last minute of round trips. Numbers above a threshold turn red, and **Copy diagnostics** puts a JSON report on the clipboard for a support ticket. Closing the sheet cancels the loop. The app uses the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-stats-swiftui%2Fserver&project-name=recipe-call-stats-swiftui&repository-name=recipe-call-stats-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`App/Sources/ContentView.swift`](App/Sources/ContentView.swift) | The join form, the video, and `StatsSheet`: its `.task` loop, the rows, the chart and **Copy diagnostics** |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins the room; `sample()` calls `room.stats()` once and keeps the result in a `@Published` history |
| [`Core/Sources/StatsCore/Stats.swift`](Core/Sources/StatsCore/Stats.swift) | Formatting, the red thresholds, the last minute of samples (`StatsHistory`) and the diagnostics JSON |
| [`Core/Sources/StatsCore/TokenClient.swift`](Core/Sources/StatsCore/TokenClient.swift) | Asks the token server for a token, and again when the SDK reconnects |
| [`App/project.yml`](App/project.yml), [`App/CallStats.xcodeproj`](App/CallStats.xcodeproj) | The Xcode project (generated from `project.yml` with XcodeGen): `purpleume-ios-sdk` at exactly 0.1.0-beta.4, `Core/` as a local package, and `TOKEN_SERVER` |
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
   cd purpleume-examples/recipe-call-stats-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/CallStats.xcodeproj` in Xcode, choose a simulator or your iPhone, and run. The simulator reaches the token server on your Mac at `http://127.0.0.1:3001`, the default. On an iPhone, set `TOKEN_SERVER` in `App/project.yml` to your Mac's address on the same Wi-Fi and run `xcodegen generate`, or change the build setting in Xcode; set your team under **Signing & Capabilities**.
4. Enter the passcode, keep the room `stats-demo` and tap **Join**. To have someone to call, run the app on a second device, or join the same room from a browser with the [`recipe-call-stats-vanilla`](../recipe-call-stats-vanilla/) example. Use headphones or mute the speakers.

Tap **Stats**. To see the numbers move, use the Network Link Conditioner (Settings > Developer on the iPhone).

### On Railway

Create a service from your copy of this repository with the root directory `recipe-call-stats-swiftui/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`ConnectOptions(tokenProvider:)`), so a reconnect stays the same participant.
2. **A loop that lives with the sheet.** **Stats** presents `StatsSheet`. Its `.task` modifier runs `await model.sample()` and sleeps two seconds, in a loop. SwiftUI cancels the task when the sheet closes, when the call ends, or when the view goes away, so `stats()` never runs for a sheet nobody sees.
3. **One summary every two seconds.** `room.stats()` returns `RoomStats` with `rttMs`, `packetLoss` (0 to 1, the worse of sending and receiving), `bitrateUp` and `bitrateDown` in bits per second, `connectionType` (`udp`, `tcp` or `relay`) and a `timestamp`. The SDK has already turned the counters into rates, so the app only formats them. `rttMs` and `packetLoss` are `nil` until measured and show a dash.
4. **Next to the numbers.** `room.connectionInfo.via` says which kind of node the call went through (`edge`, `core` or `home`), and `localParticipant.connectionQuality` gives the SDK's summary.
5. **History and thresholds.** `StatsHistory` keeps the last 30 samples, one minute, and the round trips are drawn with a `LineMark`. A number turns red above 300 ms of round trip or 3 % of loss.
6. **Reconnecting.** `stats()` needs a connected room, so ticks are skipped while `room.state` is not `.connected` and the sheet keeps its last values. `.reconnected` clears the history, since rates from before the reconnect would mislead.
7. **Copy diagnostics.** The button writes JSON to `UIPasteboard`: the room name and session id, the connection, your quality and the samples. No media and no participant names.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and set `TOKEN_SERVER` to its `https://` address for your release build. Put the address there, never the API key secret or the passcode. `NSAllowsLocalNetworking` in `Info.plist` lets debug builds use plain `http://` to your Mac; remove it when you ship.
- **What to send.** The diagnostics hold the room name and session id. If your room names say who is talking to whom, ask before attaching them to a ticket.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at ...` | Start `npm run dev` in `server/`. On an iPhone, use your Mac's address in `TOKEN_SERVER`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| `Camera: device_not_found` | The simulator has no camera. The call goes on, and **Sending** shows only the microphone |
| Dashes for round trip and loss | They are `nil` until measured: wait a few seconds after joining |
| Receiving stays at 0 kbit/s | Nobody else is publishing yet; join from a second device or a browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the stats logic (formatting and dashes, the thresholds, the last minute, the diagnostics JSON), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). `Core/` uses Foundation only, so the Swift tests run on a Mac and on Linux. No request goes to purpleUMe. `ci.sh` runs both, and builds the server's image where Docker is installed. The app's log (subsystem `com.example.purpleume.recipe-call-stats-swiftui`) shows each sample. For a scripted run on the simulator, the launch arguments `-passcode <passcode> -room <room> -autoJoin YES -showStats YES` (with `xcrun simctl launch`) fill the form, join and open the sheet.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
