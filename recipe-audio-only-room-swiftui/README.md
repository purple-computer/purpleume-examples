# An audio-only room in SwiftUI

An iPhone voice room in SwiftUI: a list of members with who has the microphone on and who is muted, a **Mute** button, buttons for where the sound goes (AirPods and other Bluetooth headsets, speaker, iPhone earpiece) and **Leave**. The token server signs every token with `maxResolution: 'audio'` and the microphone as the only source, so the room carries sound only and its minutes are billed at the audio rate. The app uses the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`), asks for the microphone only, and keeps talking with the screen locked through the `audio` background mode.

**On the Pro plan, the free allowance and the beta credit cover about 660 hours a month of a ten-person voice room during the beta** (audio only), and the free allowance alone about 330 hours after it. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-audio-only-room-swiftui%2Fserver&project-name=recipe-audio-only-room-swiftui&repository-name=recipe-audio-only-room-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/AudioOnlyRoomCore/VoiceRoom.swift`](Core/Sources/AudioOnlyRoomCore/VoiceRoom.swift) | The member rows ("Microphone on", "Muted", "Listening"), the line under the title (reconnecting, an interruption), the output chips, the end of the call in words |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins with `AudioOptions(mode: .voiceChat)`, publishes the microphone, mutes, moves the output, rebuilds the list after each event |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift), [`JoinView.swift`](App/Sources/JoinView.swift) | The list, the chips, Mute and Leave; the join form |
| [`App/Sources/TokenClient.swift`](App/Sources/TokenClient.swift), [`Core/Sources/AudioOnlyRoomCore/TokenReply.swift`](Core/Sources/AudioOnlyRoomCore/TokenReply.swift) | Asks the token server for a token, and turns its answers into messages |
| [`App/Info.plist`](App/Info.plist), [`App/project.yml`](App/project.yml) | The microphone usage string (no camera key) and the `audio` background mode, the token server's address (`TOKEN_SERVER`), the XcodeGen spec of `AudioOnlyRoom.xcodeproj` |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token with `maxResolution: 'audio'` and `sources: ['microphone']` |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, Node.js 20.6 or later, and a purpleUMe account. The app runs on iOS 17 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-audio-only-room-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/AudioOnlyRoom.xcodeproj` in Xcode and run the `AudioOnlyRoom` scheme. Xcode fetches the SDK (`purpleume-ios-sdk`, exactly `0.1.0-beta.4`). The Simulator reaches the token server as `http://127.0.0.1:3001`, the default of `TOKEN_SERVER`.
4. Join from two simulators or phones, or from one and a browser with a token from this server, in the same room. Use headphones. Lock the phone: the room goes on. Call the phone from another one: the line under the title says the room is paused, and it resumes when the call ends.

### On a phone

Set your team in the target's *Signing & Capabilities*. The phone cannot reach `127.0.0.1` on your Mac: deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in the target's build settings to its address, or to `http://<your Mac's address>:3001` on the same Wi-Fi.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-audio-only-room-swiftui/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token with `maxResolution: 'audio'` and `grants.sources: ['microphone']`. The first participant fixes a room's class, and a token with another value is refused (`forbidden`, `room_resolution_mismatch`), so every token of these rooms says `audio`. The answer carries a seat that the app sends back for a fresh token, so a reconnection stays the same participant.
2. **Joining.** `Room.connect(token:options:)` with `ConnectOptions(audio: AudioOptions(mode: .voiceChat, defaultToSpeaker: true, allowBluetooth: true))`, then `publishMicrophone()`. `room.limits.isAudioOnly` is true: in such a room the SDK refuses `publishCamera()` and `publishScreen()` with `forbidden` before anything is captured. Info.plist has `NSMicrophoneUsageDescription` only, so iOS never asks for the camera.
3. **The audio session.** The SDK sets `AVAudioSession` to `playAndRecord` with mode `voiceChat` (Apple's voice processing and echo cancellation), the speaker by default, and Bluetooth HFP and A2DP allowed: AirPods take over as soon as they connect. Received audio plays by itself, without a view.
4. **The screen locked.** `UIBackgroundModes` = `audio` in Info.plist keeps the app, and the call, running with the screen locked or another app in front. Without it iOS suspends the app, and the SDK reconnects when it returns.
5. **Interruptions.** A phone call, Siri or an alarm takes the audio: the SDK emits `RoomEvent.audioInterruption(began: true)`, then `began: false` when it ends and the session resumes. The line under the title says so meanwhile, so silence has an explanation.
6. **Where the sound goes.** `room.audio` is an `ObservableObject`: `route` and `availableOutputs` give the chips (Bluetooth only while a headset is connected), and `setOutput(_:)` moves the call. Connecting or removing AirPods changes `route` by itself.
7. **The list.** After each event the view model rebuilds plain `MemberRow` values from `remoteParticipants`: each member's microphone publication gives "Microphone on", "Muted", or "Listening" (nothing published). **Mute** calls `setMuted` on your microphone; while the server mutes you, unmuting throws `forbidden` and the app says so. When the room ends, the `disconnected` reason (and the server's reason, such as `free_allowance_exhausted`) becomes a sentence on the join screen.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Set `TOKEN_SERVER` to your deployed token server (https), and remove `NSAllowsLocalNetworking` from `Info.plist`: it allows plain `http://` to your Mac during development.
- **Who may speak.** Everyone here can talk. For a stage with listeners, give listeners `publish: false` in the token and promote speakers with a new token from your server.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` to an address the phone can reach |
| `Wrong passcode.` | Enter the `CALL_PASSCODE` of `server/.env` |
| `forbidden` with `room_resolution_mismatch` | The room was opened by a token with another `maxResolution`. Use a new room name, or give every token of the room `audio` |
| Silence after a phone call | The interruption ended without the system resuming the session. Leave and join again; the SDK resumes on its own in most cases |
| The chips have the speaker and the iPhone only | Expected in the Simulator. On a phone, connect AirPods: their chip appears by itself |
| The call stops when the phone locks | `UIBackgroundModes` with `audio` is missing from Info.plist |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the member list (order, the three statuses), of the line under the title (reconnecting, an interruption), of the output chips (AirPods, wired headphones), of the room class and of the end of the call, and of the token request and its answers, and the tests of the token server (`maxResolution: 'audio'`, the microphone only, the passcode, the seat). `Core/` imports Foundation only, so its tests run on Linux too. `ci.sh` runs both.

To try a call from the terminal, build for the Simulator and launch it with the form filled in (the launch arguments are read by the join screen):

```sh
cd App
xcodebuild -scheme AudioOnlyRoom -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/AudioOnlyRoom.app
xcrun simctl privacy booted grant microphone com.example.purpleume.recipe-audio-only-room-swiftui
xcrun simctl launch booted com.example.purpleume.recipe-audio-only-room-swiftui -passcode '<CALL_PASSCODE>' -room demo -autoJoin YES
```

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
