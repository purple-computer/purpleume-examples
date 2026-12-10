# UIKit: a video call on iPhone and iPad

A UIKit app that joins a video call with the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`), and a small Node.js server that signs its connection tokens. Two people type the same room name and see each other; a third and more are laid out in a grid. The call screen is a view controller that owns the room as its `RoomDelegate`, and a `UICollectionView` with a diffable data source keeps one cell per person, keyed by identity. The API key secret stays on the server.

For the same call in SwiftUI, see [`swiftui`](../swiftui); on Android, [`android-views`](../android-views) and [`jetpack-compose`](../jetpack-compose).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=uikit%2Fserver&project-name=uikit-token-server&repository-name=uikit-token-server&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`App/Sources/JoinViewController.swift`](App/Sources/JoinViewController.swift) | The join screen: passcode, name and room. **Join** asks for the camera and the microphone, signs in, gets a token, connects and pushes the call screen |
| [`App/Sources/CallViewController.swift`](App/Sources/CallViewController.swift) | The call: the room's delegate, publishing, the tiles in a collection view, and Mute, Video off, Flip and End in the toolbar. `TileCell` holds the SDK's `VideoView` |
| [`App/Sources/AppDelegate.swift`](App/Sources/AppDelegate.swift) | The app and scene delegates, and the token server's address from `Info.plist` |
| [`App/Sources/URLSessionHTTP.swift`](App/Sources/URLSessionHTTP.swift) | The two requests to the token server, with `URLSession` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `UIKitCall.xcodeproj` is committed), the token server's address, the scene and the camera and microphone texts |
| [`Core/`](Core) | A Swift package without UI or SDK: the token server's routes, room names, the order of the tiles, and what to say when the call ends. Its tests run with `swift test` on macOS and Linux |
| [`server/lib/app.ts`](server/lib/app.ts) | `POST /api/sign-in` and `POST /api/token`: the passcode, the session, and the token |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your Mac, Docker, Railway) |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/uikit/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001, which is where the app looks for it (`TOKEN_SERVER_URL` in `App/Config.xcconfig`). The iOS Simulator on the same Mac reaches it there.
3. Open `App/UIKitCall.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Choose an iPhone simulator or your iPhone and run.
4. Type the passcode, your name and a room name, and tap **Join**. Join the same room from a second device, or from a browser with the [`quickstart`](../quickstart) example. Use headphones or mute the speakers.

The iOS Simulator has no camera: the app joins with the microphone only and says so, and it shows the video of the others. To send video, run it on an iPhone: set your team under *Signing & Capabilities*, and put an address the phone can reach in `App/Config.xcconfig` (your Mac's address on the same Wi-Fi, such as `http:/$()/192.168.1.20:3001` with `HOST=0.0.0.0 npm run dev`, or your deployed server's `https://` address).

## How it works

1. **Sign-in.** `POST /api/sign-in` checks the passcode, which stands in for your sign-in, makes an identity `u-<uuid>` and seals it with the name into a session signed by the server. `TokenServer` in `Core/` (an actor) keeps the session and sends it as `Authorization: Bearer <session>`.
2. **The token.** `POST /api/token { room }` answers with a token for that room, signed locally with `AccessToken.mint`: the identity and the name from the session, camera and microphone, `message: false`, valid for ten minutes. The room starts when the first person joins and ends when the last one leaves.
3. **Joining.** `JoinViewController` asks for the camera and the microphone with `AVCaptureDevice.requestAccess`, then calls `Room.connect(token:options:)` with `options.tokenProvider` set, so that the SDK asks the server again when it reconnects after the token expired. Errors stay on the join screen; a connected room is handed to `CallViewController`.
4. **The room's delegate.** `CallViewController` sets `room.delegate = self` and gets every `RoomEvent` in `room(_:didReceive:)` on the main thread. It publishes what the user allowed with `publishCamera()` and `publishMicrophone()`; a publish that fails (no camera in the Simulator) leaves the call going.
5. **Tiles.** After every event the controller rebuilds its tiles from the room and applies a snapshot of identities to a `UICollectionViewDiffableDataSource`, reconfiguring the cells that stay. Whoever was there first stays first (`arrivalOrder` in `Core/`); a compositional layout puts two people on half the screen each and more in two columns.
6. **Video.** Each `TileCell` holds one SDK `VideoView`: `videoView.track = track` attaches it, `nil` detaches it (also in `prepareForReuse`). `onVideoSizeChange` reports the first frame and later size changes. Your own camera is mirrored by the SDK. Received audio plays by itself.
7. **Toolbar.** **Mute** and **Video off** call `setMuted(source:muted:)`: the track stays published and sends nothing. While the server mutes your track (a host through the REST API), unmuting throws `forbidden` and the app says so. **Flip** calls `switchCamera()`, **End** calls `room.disconnect()` and returns to the join screen, which shows why a call ended when it was not you.

The SDK sets up the audio session for a call when the room connects. With the `audio` background mode in `Info.plist` the call's audio goes on while the app is in the background; the camera pauses there, as iOS requires, and comes back by itself.

## Before you go live

- **Your sign-in.** Replace the passcode with your accounts, and decide on the server who may join which room. The app sends a room name; the identity comes from the session.
- **The server's address.** Deploy `server/`, then put its `https://` address in `App/Config.xcconfig`. The `NSAllowsLocalNetworking` entry in `Info.plist` lets debug runs use plain `http://` on your Mac and local network only; a deployed server needs `https://`.
- **The test switches.** `JoinViewController` fills the form from `CALL_PASSCODE`, `CALL_NAME`, `CALL_ROOM` and `CALL_AUTOJOIN` in the launch environment, for automated runs. It is compiled into debug builds only.
- **Screen sharing.** This app does not share the screen. `publishScreen()` shares this app's own screen through ReplayKit; add a toolbar item for it if your users show something inside your app.
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at http://127.0.0.1:3001` | Check that `npm run dev` is running. On an iPhone, `127.0.0.1` is the phone: put your Mac's address or your deployed server in `App/Config.xcconfig` |
| `wrong passcode` | Type the `CALL_PASSCODE` of `server/.env` |
| `Set CALL_PASSCODE to at least 12 characters` | Put a passcode of 12 or more characters in `server/.env` and restart |
| `unauthorized: check the API key secret ...` | Check that the secret in `server/.env` is complete and that the key has not been revoked |
| `No camera here (the iOS Simulator has none)` | Expected in the Simulator. Run on an iPhone to send video |
| `Allow the camera and the microphone ...` | Tap **Open Settings** and allow them |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Xcode cannot resolve `purpleume-ios-sdk` | *File > Packages > Reset Package Caches*. The version is a beta: keep *Exact Version* `0.1.0-beta.4` |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (the requests to the token server with a fake HTTP client, room names, the order of the tiles, the words for a call that ended) and the server's tests (the passcode, the session, the token's room, identity, lifetime and grants). No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with the server's type check and build.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
