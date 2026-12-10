# Share your iOS app's screen with SwiftUI and ReplayKit

A SwiftUI call screen with a **Share this app's screen** button: it publishes the screens of this app into a purpleUMe room with the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`), next to the camera, and turns into **Stop sharing**. The SDK captures with ReplayKit's in-app capture (`RPScreenRecorder`), so iOS shows its own prompt the first time and only this app is recorded, while it is in front. A red banner stays on screen while the others can see it. A token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-screen-share-ios-in-app%2Fserver&project-name=recipe-screen-share-ios-in-app&repository-name=recipe-screen-share-ios-in-app&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/ScreenShareCore/ShareState.swift`](Core/Sources/ScreenShareCore/ShareState.swift) | The Share button as a state machine (`idle`, `starting`, `sharing`, `stopping`), its title, the banner, and the sentences for a share that did not start |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins and publishes; `toggleShare()` calls `publishScreen()` or `unpublish(source: .screen)`; follows `trackUnpublished` when iOS ends the capture |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift), [`JoinView.swift`](App/Sources/JoinView.swift) | The banner, the tiles (cameras and other people's screens), the button; the join form |
| [`App/Sources/TokenClient.swift`](App/Sources/TokenClient.swift), [`Core/Sources/ScreenShareCore/TokenReply.swift`](Core/Sources/ScreenShareCore/TokenReply.swift) | Asks the token server for a token, and turns its answers into messages |
| [`App/Info.plist`](App/Info.plist), [`App/project.yml`](App/project.yml) | The usage strings for the camera and microphone prompts (ReplayKit needs no key), the token server's address (`TOKEN_SERVER`), the XcodeGen spec of `ScreenShareInApp.xcodeproj` |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token whose grants allow `screen`, `camera` and `microphone` |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, Node.js 20.6 or later, and a purpleUMe account. The app runs on iOS 17 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-screen-share-ios-in-app/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/ScreenShareInApp.xcodeproj` in Xcode and run the `ScreenShareInApp` scheme. Xcode fetches the SDK (`purpleume-ios-sdk`, exactly `0.1.0-beta.4`). The Simulator reaches the token server as `http://127.0.0.1:3001`, the default of `TOKEN_SERVER`.
4. Join from the app and from a browser (any purpleUMe web page with a token of the same room). Tap **Share this app's screen**, allow the recording in the iOS prompt, and watch the browser: a second video track arrives with the source `screen`. Stop from the button, or from the red recording indicator in the status bar.

### On a phone

Set your team in the target's *Signing & Capabilities*. The phone cannot reach `127.0.0.1` on your Mac: deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in the target's build settings to its address, or to `http://<your Mac's address>:3001` on the same Wi-Fi.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-screen-share-ios-in-app/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token whose grants allow `screen`, `camera` and `microphone`. Without `screen` in the grants, `publishScreen()` fails with `forbidden`.
2. **Starting.** `localParticipant.publishScreen(ScreenOptions(frameRate: 15))` starts ReplayKit's in-app capture (`RPScreenRecorder.shared().startCapture`). iOS asks the person the first time ("Allow screen recording in ..."); a refusal throws `devicePermissionDenied`, a device that cannot record throws `unsupported_browser` (the code's raw value; it means "not available here"). The capture is published as one video track with the source `screen`, a single encoding. The app needs no Info.plist key and no extension.
3. **What is shared.** Only this app's own windows, and only while it is in front: the home screen, other apps and the system prompts are not recorded. When the person switches away, the others see the last picture until the app returns. Sharing the whole device (other apps, the home screen) takes a Broadcast Upload Extension, a separate process that this recipe leaves out.
4. **The banner.** While the state is `sharing`, a red banner says that everyone sees this app's screen. It is part of what is shared, so the others see it too. iOS adds its own red recording indicator in the status bar.
5. **Stopping.** **Stop sharing** calls `localParticipant.unpublish(source: .screen)`, which stops the capture. When the person stops from the status bar indicator or Control Center, or iOS ends the capture (a phone call), the SDK unpublishes the track and emits `RoomEvent.trackUnpublished` for your own screen publication; the state machine goes back to `idle` and the button with it.
6. **Audio.** The microphone is published as its own track. The app's sound is not part of the screen share.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Set `TOKEN_SERVER` to your deployed token server (https), and remove `NSAllowsLocalNetworking` from `Info.plist`: it allows plain `http://` to your Mac during development.
- **Privacy.** Anything the app shows while sharing reaches everyone in the room: notifications drawn by the app, typed passwords, other people's data. Hide such views while `share == .sharing`, or stop sharing before showing them.
- **Your own words.** iOS's prompt names the app. Tell people before they tap what will be shared and that a banner shows while it is.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` to an address the phone can reach |
| `Wrong passcode.` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Screen recording was not allowed.` | The person tapped **Don't Allow**. iOS asks again on the next share |
| `Screen recording is not available on this device.` | ReplayKit is not available (some managed devices restrict screen recording). Try another device |
| `This call does not allow screen sharing.` | The token's grants lack `screen`: see `GRANTS` in `server/lib/token.js` |
| In the Simulator the others get a `screen` track without a picture | The Simulator starts the capture but delivers no frames. Try it on a phone |
| The others see a frozen picture | The app is in the background: in-app capture records only while it is in front |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the share state machine (start, stop, a refusal, the system ending the capture, taps while busy) and of the token request and its answers, and the tests of the token server (the passcode, the seat, the grants with `screen`). `Core/` imports Foundation only, so its tests run on Linux too. `ci.sh` runs both.

To try a call from the terminal, build for the Simulator and launch it with the form filled in (the launch arguments are read by the join screen):

```sh
cd App
xcodebuild -scheme ScreenShareInApp -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/ScreenShareInApp.app
xcrun simctl privacy booted grant microphone com.example.purpleume.recipe-screen-share-ios-in-app
xcrun simctl launch booted com.example.purpleume.recipe-screen-share-ios-in-app -passcode '<CALL_PASSCODE>' -room demo -autoJoin YES -autoShare YES
```

`-autoShare YES` taps **Share this app's screen** after joining; the iOS prompt still needs a tap.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
