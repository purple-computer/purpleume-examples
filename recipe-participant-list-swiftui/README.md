# A live participant list in SwiftUI

A list of who is in the call, under the video of an iPhone call: you first, then everyone else in the order they came, each with a microphone and camera state and a connection quality dot. When someone leaves, a line says why: they left, were removed, lost their connection. `CallModel` reads the events of the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) on the main actor, rebuilds the rows from the room after every event, and publishes them as a `@Published` array; the rows are values keyed by identity, so SwiftUI's `List` redraws only the ones that changed. A small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-list-swiftui%2Fserver&project-name=recipe-participant-list-swiftui&repository-name=recipe-participant-list-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/RosterCore/Roster.swift`](Core/Sources/RosterCore/Roster.swift) | `Member` (one row, a value), `orderRoster` (you first, then the order of arrival), `droppedFrom` (who left while reconnecting), `leftLine` and the VoiceOver label |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins the room, rebuilds the rows after every event (`sync`), and keeps the leave lines |
| [`App/Sources/ContentView.swift`](App/Sources/ContentView.swift) | The join form, the video strip, the `List` of members, **Mute / Unmute** and **Leave** |
| [`Core/Sources/RosterCore/TokenClient.swift`](Core/Sources/RosterCore/TokenClient.swift) | Asks the token server for a token, and again when the SDK reconnects |
| [`App/project.yml`](App/project.yml), [`App/ParticipantList.xcodeproj`](App/ParticipantList.xcodeproj) | The Xcode project (generated from `project.yml` with XcodeGen): `purpleume-ios-sdk` at exactly 0.1.0-beta.4, `Core/` as a local package, and `TOKEN_SERVER` |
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
   cd purpleume-examples/recipe-participant-list-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/ParticipantList.xcodeproj` in Xcode, choose a simulator or your iPhone, and run. The simulator reaches the token server on your Mac at `http://127.0.0.1:3001`, the default. On an iPhone, set `TOKEN_SERVER` in `App/project.yml` to your Mac's address on the same Wi-Fi and run `xcodegen generate`, or change the build setting in Xcode; set your team under **Signing & Capabilities**.
4. Enter the passcode and your name, keep the room `list-demo` and tap **Join**. Join the same room from a second device or from browsers with the [`recipe-participant-list-vanilla`](../recipe-participant-list-vanilla/) example, and watch the list as they come, mute and go.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-participant-list-swiftui/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it), and `TokenClient` sends it back when the SDK asks for a fresh token (`ConnectOptions(tokenProvider:)`), so a reconnect stays the same participant.
2. **The starting state.** `Room.connect` returns with `room.remoteParticipants` already filled. The model syncs once right away; `.participantJoined` comes only for people who join later.
3. **One sync after every event.** A `Task` reads `room.events`, which the SDK delivers on the main actor in order, so the model needs no locks. After each event, `sync` builds a `Member` for every participant from the room's state, and `orderRoster` keeps you first, everyone else in their place, newcomers at the end. The room's dictionary has no order, so the list keeps its own.
4. **Only changed rows redraw.** `Member` is an `Identifiable`, `Equatable` struct keyed by identity, and `members` is only replaced when it changed. `ForEach(model.members)` in the `List` redraws the rows whose value differs.
5. **Microphone and camera.** Each state reads `participant.getPublication(.microphone)` and `.camera`: no publication is off, `muted` is muted. **Mute / Unmute** uses `setMuted(source: .microphone, muted:)`, so the track stays published and the others see muted, not off.
6. **Joins and leaves.** `.participantLeft(participant:reason:)` carries the server's reason; `leftLine` turns `left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced` and `room_closed` into a line, with a default for reasons a newer server may add.
7. **Names and VoiceOver.** The token carries the name typed at join, and the SDK gives it back as `participant.name`; the identity stays an id. Each row is one accessibility element read as "Ada, microphone muted, camera on, connection good".
8. **Reconnecting.** On `.reconnecting` the list is dimmed. On `.reconnected` the SDK has caught up with the room; the model syncs again, and each member that sync dropped gets a "left while you were reconnecting" line.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and set `TOKEN_SERVER` to its `https://` address for your release build; never the API key secret or the passcode. `NSAllowsLocalNetworking` in `Info.plist` lets debug builds use plain `http://` to your Mac; remove it when you ship.
- **Names come from the server.** Take the display name from your user's profile on the server instead of the form, so nobody can join as someone else's name.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at ...` | Start `npm run dev` in `server/`. On an iPhone, use your Mac's address in `TOKEN_SERVER`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Token server: the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| `Camera: device_not_found` | The simulator has no camera: your row shows the camera off, and the call goes on |
| `Microphone: device_permission_denied` | Allow the microphone for the app in Settings, then join again |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the list logic (the microphone and camera states, you first and the order of arrival, who was dropped while reconnecting, the leave lines, the VoiceOver label), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). `Core/` uses Foundation only, so the Swift tests run on a Mac and on Linux. No request goes to purpleUMe. `ci.sh` runs both, and builds the server's image where Docker is installed. The app's log (subsystem `com.example.purpleume.recipe-participant-list-swiftui`) shows the list after each change. For a scripted run on the simulator, the launch arguments `-passcode <passcode> -room <room> -autoJoin YES` (with `xcrun simctl launch`) fill the form and join.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
