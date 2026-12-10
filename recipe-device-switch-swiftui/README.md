# Switch camera and audio output in a SwiftUI call

A SwiftUI call screen with two controls: **Back camera / Front camera** moves your published camera to the other lens, and the audio menu lists where the call plays (speaker, iPhone earpiece, wired headphones, AirPods and other Bluetooth headsets) and lets you choose. Both are calls of the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`): `localParticipant.switchCamera()` and `room.audio`, which does the `AVAudioSession` work. A token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-device-switch-swiftui%2Fserver&project-name=recipe-device-switch-swiftui&repository-name=recipe-device-switch-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/DeviceSwitchCore/DeviceSwitch.swift`](Core/Sources/DeviceSwitchCore/DeviceSwitch.swift) | The camera button's title, the audio menu (order, the line in use) and the sentences for a switch that failed |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins and publishes; `switchCamera()` and `setOutput(_:)`; maps the SDK's `AudioRoute` and `AudioOutput` to the Core's types |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift), [`Tiles.swift`](App/Sources/Tiles.swift), [`JoinView.swift`](App/Sources/JoinView.swift) | The call with the two controls; the video tiles; the join form |
| [`App/Sources/TokenClient.swift`](App/Sources/TokenClient.swift), [`Core/Sources/DeviceSwitchCore/TokenReply.swift`](Core/Sources/DeviceSwitchCore/TokenReply.swift) | Asks the token server for a token, and turns its answers into messages |
| [`App/Info.plist`](App/Info.plist), [`App/project.yml`](App/project.yml) | The usage strings for the prompts and the `audio` background mode, the token server's address (`TOKEN_SERVER`), the XcodeGen spec of `DeviceSwitch.xcodeproj` |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token for the camera and the microphone |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, Node.js 20.6 or later, and a purpleUMe account. The app runs on iOS 17 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-device-switch-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/DeviceSwitch.xcodeproj` in Xcode and run the `DeviceSwitch` scheme. Xcode fetches the SDK (`purpleume-ios-sdk`, exactly `0.1.0-beta.4`). The Simulator reaches the token server as `http://127.0.0.1:3001`, the default of `TOKEN_SERVER`.
4. Enter the passcode and join from two devices, or from one device and a browser (any purpleUMe web page with a token of the same room). Tap **Back camera** and look at the other screen; connect AirPods and open the audio menu. The Simulator has no camera and one audio output, so the switches do nothing visible there; use a phone.

### On a phone

Set your team in the target's *Signing & Capabilities*. The phone cannot reach `127.0.0.1` on your Mac: deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in the target's build settings to its address, or to `http://<your Mac's address>:3001` on the same Wi-Fi.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-device-switch-swiftui/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room with a new identity, allowing the camera and the microphone. The answer also carries a seat: the app sends it back when the SDK asks for a fresh token (`tokenProvider`), so a reconnection stays the same participant.
2. **The camera.** `publishCamera(CameraOptions(position: .front))`, then `localParticipant.switchCamera()` moves the published camera to the other lens. The publication and its track sid stay the same, so the others keep the same tile and see the new picture after a moment. `localParticipant.cameraPosition` is `@Published`: the button reads it and names the lens it switches to. The self-view is mirrored for the front camera only (`TrackVideoView(track:)` with `mirrored: nil`). On a device with one camera `switchCamera()` throws `deviceNotFound`, and the app says so.
3. **The audio output.** While connected, the SDK configures `AVAudioSession` (`playAndRecord`, mode `videoChat`, Bluetooth HFP and A2DP allowed, speaker by default) and drives `room.audio`, an `ObservableObject`. `audio.route` (`speaker`, `receiver`, `headphones`, `bluetooth`, `other`) is `@Published`, so the label and the menu follow AirPods being connected or taken out without a call. `audio.availableOutputs` lists `.bluetooth` only while a headset is connected. Choosing a line calls `audio.setOutput(_:)`: an output override for the speaker, the earpiece with voice processing, the preferred input for Bluetooth; **Automatic** hands the choice back to iOS.
4. **The microphone follows the output.** While AirPods play the call, their microphone is used. iOS has no separate microphone choice for a call.
5. **Seeing it happen.** The app logs `RoomEvent.audioRouteChanged` (`xcrun simctl spawn booted log stream --predicate 'subsystem == "com.example.purpleume.recipe-device-switch-swiftui"'`, or Console.app for a phone), so you can see iOS move the call when a headset comes or goes.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Set `TOKEN_SERVER` to your deployed token server (https), and remove `NSAllowsLocalNetworking` from `Info.plist`: it allows plain `http://` to your Mac during development.
- **AirPods and the system picker.** iOS also lets people move call audio from Control Center. The menu follows because it reads `audio.route`; do not keep your own copy of the route.
- **Phone-call behaviour.** The default without a headset is the speaker, for video calls. For a call held to the ear, connect with `ConnectOptions(audio: AudioOptions(mode: .voiceChat, defaultToSpeaker: false))`.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` to an address the phone can reach |
| `Wrong passcode.` | Enter the `CALL_PASSCODE` of `server/.env` |
| `This device has no other camera.` | Expected on devices with one camera |
| `No camera found on this device.` | Expected in the Simulator |
| The audio menu has the speaker and the iPhone only | Expected in the Simulator. On a phone, connect a headset; it appears in the menu by itself |
| `No Bluetooth headset is connected.` | The headset disconnected between opening the menu and choosing it. Connect it again |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the menu (the order, the line in use, wired headphones, AirPods), of the camera button and its errors, and of the token request and its answers, and the tests of the token server (the passcode, the seat, the room and the name). `Core/` imports Foundation only, so its tests run on Linux too. `ci.sh` runs both.

To try a call from the terminal, build for the Simulator and launch it with the form filled in (the launch arguments are read by the join screen):

```sh
cd App
xcodebuild -scheme DeviceSwitch -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/DeviceSwitch.app
xcrun simctl privacy booted grant microphone com.example.purpleume.recipe-device-switch-swiftui
xcrun simctl launch booted com.example.purpleume.recipe-device-switch-swiftui -passcode '<CALL_PASSCODE>' -room demo -autoJoin YES
```

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
