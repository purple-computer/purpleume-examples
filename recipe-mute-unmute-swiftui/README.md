# Mute and camera-off controls in SwiftUI

A SwiftUI call screen with a microphone button and a camera button, and a tile for everyone that shows a "mic off" badge when they are muted and their initials when their camera is off. A host, who joins with a second passcode, long-presses someone's tile to mute their microphone or camera from the server; that person's app says so and cannot unmute until the host allows it again. The app uses the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`); a token server in `server/` signs the tokens and calls the REST API for the host.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-mute-unmute-swiftui%2Fserver&project-name=recipe-mute-unmute-swiftui&repository-name=recipe-mute-unmute-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20two%20different%20passcodes%20of%20at%20least%2012%20characters%3A%20one%20for%20guests%2C%20one%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/MuteUnmuteCore/MuteState.swift`](Core/Sources/MuteUnmuteCore/MuteState.swift) | What a tile, a button and the host notice show, from the publications' muted flags; the body of `/api/mute` |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins and publishes; `toggle(_:)` mutes your own track, `hostMute(...)` asks the server to mute someone else, `refresh()` rebuilds the tiles after each event |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift), [`JoinView.swift`](App/Sources/JoinView.swift) | The tiles with the host's long-press menu, the two buttons; the join form |
| [`App/Sources/TokenClient.swift`](App/Sources/TokenClient.swift), [`Core/Sources/MuteUnmuteCore/TokenReply.swift`](Core/Sources/MuteUnmuteCore/TokenReply.swift) | Asks the token server for a token (and whether this is a host), and calls `/api/mute` for a host |
| [`App/Info.plist`](App/Info.plist), [`App/project.yml`](App/project.yml) | The usage strings for the prompts and the `audio` background mode, the token server's address (`TOKEN_SERVER`), the XcodeGen spec of `MuteUnmute.xcodeproj` |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode (guest or host) and signs the token with `@purpleume/server` |
| [`server/lib/mute.js`](server/lib/mute.js) | `POST /api/mute`: checks the host passcode and calls `participants.mute` of the REST API |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, Node.js 20.6 or later, and a purpleUMe account. The app runs on iOS 17 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-mute-unmute-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose two different passcodes of at least 12 characters: `CALL_PASSCODE` for guests and `HOST_PASSCODE` for hosts. Then:

   ```sh
   npm run dev
   ```

3. Open `App/MuteUnmute.xcodeproj` in Xcode and run the `MuteUnmute` scheme. Xcode fetches the SDK (`purpleume-ios-sdk`, exactly `0.1.0-beta.4`). The Simulator reaches the token server as `http://127.0.0.1:3001`, the default of `TOKEN_SERVER`.
4. Join once with the host passcode and once, on a second simulator or a phone, with the guest passcode, in the same room. Use headphones or mute the speakers. On the host's screen, long-press the guest's tile and choose **Mute microphone**.

### On a phone

Set your team in the target's *Signing & Capabilities*. The phone cannot reach `127.0.0.1` on your Mac: deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in the target's build settings to its address, or to `http://<your Mac's address>:3001` on the same Wi-Fi.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-mute-unmute-swiftui/server`, and add `PURPLEUME_API_SECRET`, `CALL_PASSCODE` and `HOST_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with a passcode in the `Authorization` header. With `HOST_PASSCODE` the server makes a `host-...` identity and answers `host: true`; with `CALL_PASSCODE` a `user-...` identity. Both tokens allow the camera and the microphone. The answer carries a seat that the app sends back when the SDK asks for a fresh token (`tokenProvider`), so a reconnection stays the same participant, with the same role.
2. **Your own buttons.** `localParticipant.setMuted(publication, muted:)` mutes or unmutes your microphone or camera. A muted track stays published and sends nothing, and the others get `RoomEvent.trackMuted`. Each button reads its `LocalTrackPublication` (`mutedByPublisher`, `mutedByServer`), so it shows the state whoever changed it. While the app is in the background the SDK mutes the camera by itself, and unmutes it when the app returns.
3. **The tiles.** The view model reads `room.events` and, after each event, rebuilds plain `TileState` values from the SDK: for each participant, `getPublication(.microphone)?.muted` gives the badge, and the camera's track while it is not muted gives the video; otherwise the initials. The `ForEach` keys the tiles by identity, so a mute redraws one tile. Each tile has one `accessibilityLabel`, "microphone off, camera on", for VoiceOver.
4. **A host mutes someone.** The host's long press (`contextMenu`) sends `POST /api/mute` with `{ room, identity, source, muted }` and the host passcode. The server checks the passcode and calls `participants.mute(room, identity, { muted, sources: [source] })`. Everyone's tile changes when the room reports `trackMuted`, not when the request returns.
5. **Being muted by the host.** The muted person's app sees `mutedByServer` on its own publication and shows "The host muted your microphone." While it lasts, `setMuted(publication, muted: false)` throws `forbidden` and changes nothing. A mute from the server holds for that identity and source until the room closes, even across a new publish or a rejoin; only the server lifts it, here with **Allow microphone** in the host's menu (`muted: false`). A track you muted yourself stays muted when the host lifts theirs.

## Before you go live

- **Sign-in and roles.** The two passcodes stand in for your sign-in and your host role: anyone with the host passcode can mute anyone in any room of this app. Replace them with your own authentication, check on the server that the caller hosts *that* room, and keep a record of who muted whom (the server logs one line per request).
- **The server address.** Set `TOKEN_SERVER` to your deployed token server (https), and remove `NSAllowsLocalNetworking` from `Info.plist`: it allows plain `http://` to your Mac during development.
- **Say who did it.** The muted person sees that the host muted them. If several people can mute, send the host's name with a message (`room.sendMessage`, with the `message` grant in the token) or show it from your own records.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` to an address the phone can reach |
| `Wrong passcode.` | Enter the `CALL_PASSCODE` (guest) or the `HOST_PASSCODE` (host) of `server/.env` |
| `The host muted your microphone. Only the host can allow it again.` | Expected while the host mutes you. The host uses **Allow microphone** |
| `only a host can mute people` | Join with the `HOST_PASSCODE` to see the menu |
| `not in the room` | The person left before the request arrived |
| `No camera found on this device.` | Expected in the Simulator: its tile shows initials |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the tiles (the badge, video or initials, the order, the VoiceOver label), of the buttons whoever holds the mute, of the host notice and of the request bodies, and the tests of the token server (guest and host, the seat) and of `/api/mute` (only a host, only guests, the REST call). `Core/` imports Foundation only, so its tests run on Linux too. `ci.sh` runs both.

To try a call from the terminal, build for the Simulator and launch it with the form filled in (the launch arguments are read by the join screen):

```sh
cd App
xcodebuild -scheme MuteUnmute -destination 'platform=iOS Simulator,name=iPhone 17' -derivedDataPath build build
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/MuteUnmute.app
xcrun simctl privacy booted grant microphone com.example.purpleume.recipe-mute-unmute-swiftui
xcrun simctl launch booted com.example.purpleume.recipe-mute-unmute-swiftui -passcode '<CALL_PASSCODE>' -room demo -autoJoin YES
```

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
