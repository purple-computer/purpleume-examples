# Manage the iOS audio session yourself in a SwiftUI call

A SwiftUI video call that runs `AVAudioSession` itself instead of leaving it to the SDK: the room is connected with `AudioOptions(manageSession: false)`, and the app sets the category, the mode and the options, activates the session, follows interruptions and route changes, offers a speaker switch, and hands the audio back to other apps when the call ends. This is the starting point when your app already owns its audio session (a music or meditation app that adds calls, your own CallKit integration). It uses the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-ios-audio-session%2Fserver&project-name=recipe-ios-audio-session&repository-name=recipe-ios-audio-session&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/AudioSessionCore/SessionPlan.swift`](Core/Sources/AudioSessionCore/SessionPlan.swift) | The decisions as plain values: category, mode and options for a video or a voice call, what to do with an interruption and a route change, the output label |
| [`App/Sources/AudioSessionManager.swift`](App/Sources/AudioSessionManager.swift) | Applies them with AVFoundation: `setCategory`, `setActive`, the notifications, `overrideOutputAudioPort`, deactivation with `.notifyOthersOnDeactivation` |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Starts the session, connects with `manageSession: false`, publishes, sets the plan again after publishing and after a rejoin |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift), [`JoinView.swift`](App/Sources/JoinView.swift), [`Tiles.swift`](App/Sources/Tiles.swift) | The call with the output, the paused line and the speaker switch; the join form with the style picker |
| [`App/Sources/TokenClient.swift`](App/Sources/TokenClient.swift), [`Core/Sources/AudioSessionCore/TokenReply.swift`](Core/Sources/AudioSessionCore/TokenReply.swift) | Asks the token server for a token, and turns its answers into messages |
| [`App/Info.plist`](App/Info.plist), [`App/project.yml`](App/project.yml) | The usage strings for the prompts and the `audio` background mode, the token server's address (`TOKEN_SERVER`), the XcodeGen spec of `AudioSessionRecipe.xcodeproj` |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token for the camera and the microphone |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, Node.js 20.6 or later, and a purpleUMe account. The app runs on iOS 17 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-ios-audio-session/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/AudioSessionRecipe.xcodeproj` in Xcode and run the `AudioSessionRecipe` scheme. Xcode fetches the SDK (`purpleume-ios-sdk`, exactly `0.1.0-beta.4`). The Simulator reaches the token server as `http://127.0.0.1:3001`, the default of `TOKEN_SERVER`.
4. Pick **Video call (speaker)** or **Voice call (earpiece)** and join, from a phone and a browser (any purpleUMe web page with a token of the same room). Play music in another app first: it stops when you join and resumes when you leave. Receive a phone call during the call, connect and remove AirPods, and watch the log: `xcrun simctl spawn booted log stream --predicate 'subsystem == "com.example.purpleume.recipe-ios-audio-session"'`, or Console.app for a phone.

### On a phone

Set your team in the target's *Signing & Capabilities*. The phone cannot reach `127.0.0.1` on your Mac: deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in the target's build settings to its address, or to `http://<your Mac's address>:3001` on the same Wi-Fi.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-ios-audio-session/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The SDK steps aside.** `Room.connect(token:options:)` with `ConnectOptions(audio: AudioOptions(manageSession: false))`: the SDK does not configure, activate or deactivate `AVAudioSession`. It still reports `audioRouteChanged` and `audioInterruption` events, and `room.audio.setOutput(_:)` still works; this app uses `AVAudioSession` directly instead.
2. **The plan.** `sessionPlan(.video)` is `playAndRecord`, mode `videoChat`, options `allowBluetoothHFP`, `allowBluetoothA2DP` and `defaultToSpeaker`; `sessionPlan(.voice)` is `playAndRecord`, mode `voiceChat`, Bluetooth allowed, the earpiece by default. Both modes turn on Apple's voice processing (echo cancellation). `AudioSessionManager.start` applies it with `setCategory(_:mode:options:)` and `setActive(true)` before `Room.connect`.
3. **Setting it again once audio runs.** When the microphone starts, WebRTC's audio unit applies its own category options to the shared session even with `manageSession: false`: on iOS 27 the options went from `defaultToSpeaker` + Bluetooth HFP + A2DP (44) to Bluetooth HFP alone (4), while category and mode stayed. The app logs the session after `publishMicrophone()` and calls `start` again, and does the same after `RoomEvent.reconnected`, when a rejoin can restart the audio unit.
4. **Interruptions.** `AVAudioSession.interruptionNotification`: on `.began` the system has already stopped the audio, and the app shows that the call is paused while the room stays connected. On `.ended` with `.shouldResume` it calls `setActive(true)`; without it (another app kept the audio) it shows **Resume audio** and waits for the person.
5. **Routes.** `AVAudioSession.routeChangeNotification` updates the output label from `currentRoute.outputs.first?.portType`. The **Speaker** switch uses `overrideOutputAudioPort(.speaker)` and `.none`. When headphones or AirPods go away (`.oldDeviceUnavailable`) with the switch on, the app sets the override again.
6. **Leaving.** After `room.disconnect()`, `setActive(false, options: .notifyOthersOnDeactivation)` gives the audio back, so the music the person stopped for the call can resume. A room that ends by itself (`disconnected`) does the same.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Set `TOKEN_SERVER` to your deployed token server (https), and remove `NSAllowsLocalNetworking` from `Info.plist`: it allows plain `http://` to your Mac during development.
- **Your own CallKit code.** When your app reports calls to CallKit, the system activates the session: configure it in `provider(_:perform:)` for the start and answer actions, and leave `setActive` to `provider(_:didActivate:)` and `provider(_:didDeactivate:)`. The rest of this recipe (the plan, setting it again after publishing, routes) stays the same.
- **Check on your devices.** Log `describe()` after joining on the iPhone models you support, as this app does: what the audio unit changes is a WebRTC detail and can differ between versions.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` to an address the phone can reach |
| `Wrong passcode.` | Enter the `CALL_PASSCODE` of `server/.env` |
| The call plays on the earpiece in a video call | The options were replaced when audio started: keep the second `start` after `publishMicrophone()` |
| `Audio is still in use by another app.` | Another app holds the audio after an interruption. Tap **Resume audio** again when it is done |
| Music does not resume after leaving | The session was not deactivated with `.notifyOthersOnDeactivation`, or another room is still connected |
| `No camera found on this device.` | Expected in the Simulator; it also has a single audio output |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the plan (each style, without Bluetooth), of the interruption and route decisions and of the output labels, and of the token request and its answers, and the tests of the token server (the passcode, the seat, the room and the name). `Core/` imports Foundation only, so its tests run on Linux too. `ci.sh` runs both.

To try a call from the terminal, build for the Simulator and launch it with the form filled in (the launch arguments are read by the join screen):

```sh
cd App
xcodebuild -scheme AudioSessionRecipe -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/AudioSessionRecipe.app
xcrun simctl privacy booted grant microphone com.example.purpleume.recipe-ios-audio-session
xcrun simctl launch booted com.example.purpleume.recipe-ios-audio-session -passcode '<CALL_PASSCODE>' -room demo -autoJoin YES -style voice
```

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
