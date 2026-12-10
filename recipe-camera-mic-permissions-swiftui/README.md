# Ask for camera and microphone access in SwiftUI

A SwiftUI screen that stands before a video call and handles every answer to the iOS permission prompts: it explains and asks, joins with the microphone only when the camera is refused or blocked, sends the person to Settings when only Settings can help, and reads the answers again when they come back. The call joins with a token that allows only what the person allowed, and says so in words when the device has no camera. It uses `AVCaptureDevice` from AVFoundation and the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a token server in `server/` signs the tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-mic-permissions-swiftui%2Fserver&project-name=recipe-camera-mic-permissions-swiftui&repository-name=recipe-camera-mic-permissions-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/PermissionsCore/PermissionGate.swift`](Core/Sources/PermissionsCore/PermissionGate.swift) | `decide(camera:microphone:)` turns the two answers into one `Gate` for the screen: its line, its buttons and the token's sources |
| [`App/Sources/PermissionModel.swift`](App/Sources/PermissionModel.swift) | Reads `AVCaptureDevice.authorizationStatus`, asks with `requestAccess`, opens Settings |
| [`App/Sources/GateView.swift`](App/Sources/GateView.swift) | The gate screen; reads the answers again when the scene becomes active |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift), [`CallView.swift`](App/Sources/CallView.swift) | Joins, publishes what was allowed, and shows the tiles |
| [`App/Sources/TokenClient.swift`](App/Sources/TokenClient.swift), [`Core/Sources/PermissionsCore/TokenReply.swift`](Core/Sources/PermissionsCore/TokenReply.swift) | Asks the token server for a token with the allowed sources, and turns its answers into messages |
| [`App/Info.plist`](App/Info.plist), [`App/project.yml`](App/project.yml) | The usage strings for the prompts, the token server's address (`TOKEN_SERVER`), the XcodeGen spec of `CameraMicPermissions.xcodeproj` |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token for the sources asked, `camera` and `microphone` at most |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, Node.js 20.6 or later, and a purpleUMe account. The app runs on iOS 17 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-mic-permissions-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/CameraMicPermissions.xcodeproj` in Xcode and run the `CameraMicPermissions` scheme on a simulator. Xcode fetches the SDK (`purpleume-ios-sdk`, exactly `0.1.0-beta.4`). The Simulator reaches the token server as `http://127.0.0.1:3001`, the default of `TOKEN_SERVER`.
4. Enter the passcode and tap **Continue**. Try the other answers too: refuse the camera, refuse the microphone, turn access on or off in Settings while the app is open. iOS remembers answers, so start each try from a fresh install, or reset them:

   ```sh
   xcrun simctl privacy booted reset all com.example.purpleume.recipe-camera-mic-permissions-swiftui
   ```

   The Simulator has no camera: with the camera allowed, the call says "No camera found on this device" and goes on with the microphone. Use a phone to see your own video.

### On a phone

Set your team in the target's *Signing & Capabilities*. The phone cannot reach `127.0.0.1` on your Mac: deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in the target's build settings to its address, or to `http://<your Mac's address>:3001` on the same Wi-Fi.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-camera-mic-permissions-swiftui/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **Four answers, one state.** `AVCaptureDevice.authorizationStatus(for:)` reports `notDetermined`, `authorized`, `denied` or `restricted` for `.video` and `.audio`. `decide(camera:microphone:)` maps the pair to `ask`, `ready`, `cameraDenied`, `cameraRestricted`, `microphoneDenied` or `microphoneRestricted`. A call needs the microphone; the camera is optional.
2. **Asking.** **Continue** awaits `AVCaptureDevice.requestAccess(for: .video)` and then `.audio`. iOS shows each prompt once per install; after that `requestAccess` returns the earlier answer without a prompt, so the only way back is Settings (`UIApplication.openSettingsURLString`). The purpleUMe SDK never asks by itself in this app, because the gate has asked first.
3. **Denied and restricted are different.** `denied` is the person's own answer: the gate offers **Open Settings**. `restricted` means Screen Time or a device policy blocks the device and the person cannot change it: the gate says so and offers no button that would not help.
4. **Back from Settings.** `GateView` watches `scenePhase` and calls `refresh()` on `.active`. Turning access *off* in Settings ends the running app (iOS does this); turning it *on* returns to the same screen, which updates.
5. **The token follows the answer.** The app sends `sources: ["camera", "microphone"]` or `["microphone"]` with the passcode. The server accepts only a non-empty subset of those two and writes it into the token's grants, so a person who refused the camera joins with a token that cannot publish one.
6. **No camera.** After `Room.connect`, `publishMicrophone()` and then `publishCamera()`. On the Simulator and on devices without a camera, `publishCamera()` throws `PurpleumeError` with `deviceNotFound`; `deviceInUse` when another app holds it. The call says so and goes on with the microphone, instead of showing a black tile without a word.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Set `TOKEN_SERVER` to your deployed token server (https), and remove `NSAllowsLocalNetworking` from `Info.plist`: it allows plain `http://` to your Mac during development.
- **Your own words.** `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` are shown in the prompts. Write what your app does with the camera and the microphone, in your users' languages.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| The prompt does not appear again | iOS remembers the answer. Use **Open Settings**, delete the app, or `xcrun simctl privacy booted reset all <bundle id>` |
| The app closes after you change access in Settings | iOS ends an app when its camera or microphone access is turned off. Open it again |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` to an address the phone can reach |
| `Wrong passcode.` | Enter the `CALL_PASSCODE` of `server/.env` |
| `No camera found on this device.` | Expected in the Simulator and on devices without a camera |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `decide` (every pair of answers that matters: before asking, refused, restricted, the microphone only), of the token request and its answers, and of the token server (the passcode, the seat, and the sources: both, the microphone only, nothing else). `Core/` imports Foundation only, so its tests run on Linux too. `ci.sh` runs both.

To try a call from the terminal, build for the Simulator, allow both, and launch with the form filled in (the launch arguments are read by `GateView`):

```sh
cd App
xcodebuild -scheme CameraMicPermissions -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/CameraMicPermissions.app
xcrun simctl privacy booted grant microphone com.example.purpleume.recipe-camera-mic-permissions-swiftui
xcrun simctl launch booted com.example.purpleume.recipe-camera-mic-permissions-swiftui -passcode '<CALL_PASSCODE>' -room demo -autoJoin YES
```

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
