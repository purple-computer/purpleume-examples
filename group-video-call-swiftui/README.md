# Group video meeting in SwiftUI

A meeting app for iPhone and iPad written with SwiftUI and the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`). The host creates a meeting id with a passcode and sends it around; everyone who enters it with a name joins the same grid. One `@Observable` model owns the room and rebuilds the tiles after every event; a `LazyVGrid` shows a tile per person and changes its columns as people come and go. **Share screen** shares this app's own screen (ReplayKit in-app capture); a share spans the full row, and on everyone else's screen it takes the whole view when it starts. A tap on any tile puts it on the whole screen, a second tap goes back. The server in `server/` makes the meeting ids and the connection tokens; the API key secret never reaches the app. It needs no database.

The same use case in other stacks: [Next.js](../group-video-call), [Express](../group-video-call-express), [Flutter](../group-video-call-flutter), [Jetpack Compose](../group-video-call-jetpack-compose). The SwiftUI basics are in [`swiftui`](../swiftui).

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call-swiftui%2Fserver&project-name=group-video-call-swiftui-server&repository-name=group-video-call-swiftui-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20of%20at%20least%2012%20characters%20that%20creates%20meetings&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile.

| File | What it does |
| --- | --- |
| [`App/Sources/MeetingModel.swift`](App/Sources/MeetingModel.swift) | Joins the meeting, publishes the camera and microphone, turns the room into tiles after every event; mute, camera, switch camera, screen share |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift) | The `LazyVGrid` of `TrackVideoView`s, the spotlight and the buttons |
| [`App/Sources/HomeView.swift`](App/Sources/HomeView.swift) | The meeting id, your name, the host passcode and **New meeting** |
| [`App/Sources/GroupCallApp.swift`](App/Sources/GroupCallApp.swift), [`App/Sources/URLSessionHTTP.swift`](App/Sources/URLSessionHTTP.swift) | One `MeetingModel` per meeting; the requests with `URLSession` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `GroupCall.xcodeproj` is committed), the server's address, and the camera and microphone texts |
| [`Core/`](Core) | A Swift package without UI or SDK: the server's three routes, the columns, the order of the tiles and the spotlight. Its tests run with `swift test` on macOS and Linux |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: the passcode, the name, and the token for the meeting's room with camera, microphone and screen |
| [`server/lib/meetings.ts`](server/lib/meetings.ts), [`server/lib/session.ts`](server/lib/session.ts) | Meeting ids (a random part and a MAC of it) and the attendee's signed session |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your Mac, Docker, Railway) |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001, which is where the app looks for it (`SERVER_URL` in `App/Config.xcconfig`). The iOS Simulator on the same Mac reaches it there.
3. Open `App/GroupCall.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Choose a simulator or your iPhone and run.
4. Type the host passcode and tap **New meeting**. The id is filled in and copied; type your name and tap **Join**. Allow the camera and the microphone.
5. Join the same meeting from a second simulator or iPhone with another name. Tap **Share screen** to show this app's screen. Use headphones or mute the speakers.

The iOS Simulator has no camera: the app joins there with the microphone, says `device_not_found`, and shows everyone else's video. On an iPhone, set your team under *Signing & Capabilities* and put an address the phone can reach in `App/Config.xcconfig` (your Mac on the same Wi-Fi with `HOST=0.0.0.0 npm run dev`, or the deployed server's `https://` address).

## How it works

1. **Meeting ids without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up id gets `no such meeting`. Capitals and spaces in a typed id do not matter (`MeetingAPI.tidy`).
2. **Who joins.** `POST /api/meetings/<id>/join` with a name makes a random identity and seals it, with the meeting id and the name, into a session signed by the server. The app keeps it in the `Attendee` and sends it as `Authorization: Bearer <session>`; it never picks a room or an identity.
3. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and the session, then signs a token locally with `AccessToken.mint`: the room, the identity and the name from the server, `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. The app sets the same request as `ConnectOptions.tokenProvider`, so the SDK fetches a fresh token when it reconnects.
4. **The model owns the room.** `GroupCallApp` creates one `MeetingModel` when you join and drops it when you go back. The model asks for the camera and the microphone with `AVCaptureDevice.requestAccess`, calls `Room.connect(token:options:)`, publishes what was allowed, and reads `room.events` in a `Task`. After every event it rebuilds the list of tiles from `room.localParticipant` and `room.remoteParticipants`; the views only read it.
5. **Video in SwiftUI.** Each tile is the SDK's `TrackVideoView(track:fit:)`, a `UIViewRepresentable` around its `VideoView`. Tiles are keyed by identity and kind, so a video view stays with the same person when someone joins or leaves. Received audio plays by itself.
6. **The grid.** `ceil(sqrt(n))` columns for `n` cameras (`columnsFor` in [`Core/Sources/MeetingCore/Layout.swift`](Core/Sources/MeetingCore/Layout.swift)); a screen share is its own tile spanning the row above the cameras. Each tile has the name, `(muted)` when the microphone is muted, and the first letter while the camera is off.
7. **Screen share.** **Share screen** calls `publishScreen()`: iOS asks once, then the SDK sends this app's screen while the app is in the foreground. **Stop sharing** calls `unpublish(source: .screen)`. When someone else's share arrives (`trackSubscribed` with source `.screen`) and nothing is in the spotlight, it takes the whole screen.
8. **Mute, camera, leave.** **Mute** and **Camera off** call `setMuted(source:muted:)`: the track stays published and sends nothing. While the server mutes one of your tracks, unmuting throws `forbidden`. **Switch** flips between the front and back camera. While the SDK restores a lost connection the screen says `Reconnecting...`.

With the `audio` background mode the meeting's audio goes on while the app is in the background; the camera pauses there and comes back by itself.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **The server's address.** Deploy `server/`, then put its `https://` address in `App/Config.xcconfig`. `NSAllowsLocalNetworking` in `Info.plist` lets debug runs use plain `http://` on your Mac and local network only.
- **The test switches.** `HomeView` fills the form from `MEETING_ID`, `CALL_NAME` and `CALL_AUTOJOIN` in the launch environment, for automated runs. It is compiled into debug builds only.
- **What people share.** `publishScreen()` records this app only, while it is in the foreground: put what people present (documents, slides) inside your app. For other apps or a desktop, people present from a browser and the iOS app shows their share. If you drop screen share, also remove `screen` from the token's sources.
- **Meeting ids last.** A meeting id stays valid until you change the API key. If ids should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard, so that a leaked passcode or meeting id cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://127.0.0.1:3001` | Check that `npm run dev` is running. On an iPhone, `127.0.0.1` is the phone: put your Mac's address or the deployed server in `App/Config.xcconfig` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `no such meeting` | The id is incomplete, or it was made with another API key |
| `device_not_found` in the Simulator | Expected: the Simulator has no camera. Run on an iPhone to send video |
| `device_permission_denied` | Allow the camera and the microphone for the app in Settings |
| **Share screen** does nothing | iOS asked and the request was declined; tap it again. It shares only while the app is in the foreground |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Xcode cannot resolve `purpleume-ios-sdk` | *File > Packages > Reset Package Caches*. The version is a beta: keep *Exact Version* `0.1.0-beta.4` |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (the columns, the order of the tiles and the spotlight: a second tap, someone leaving, a new screen share; the requests: a typed id tidied, the session as Bearer, the server's errors, an unreachable server) and of the server: meeting ids, the host passcode, the name, the token's room, identity, lifetime and grants with `screen`, and no token without a session, with a forged or expired one, or with the session of another meeting. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with the server's type check and build.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection](https://purpleume.com/docs/reconnection/).
