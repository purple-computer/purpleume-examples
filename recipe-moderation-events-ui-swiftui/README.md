# Moderation state on video tiles in SwiftUI

An iPhone call whose tiles say what moderation did to each video: a caption over a blurred video, a card over a blocked one, a small badge for checked, not checked or paused, a status line for your own video, and a list of every moderation event of the call. `CallModel` turns the moderation events of the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) and each publication's `moderation` state into a `@Published` array of tiles; SwiftUI draws each one as a `TrackVideoView` with the overlay on top. A small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-events-ui-swiftui%2Fserver&project-name=recipe-moderation-events-ui-swiftui&repository-name=recipe-moderation-events-ui-swiftui&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your Mac.

| File | What it does |
| --- | --- |
| [`Core/Sources/ModerationCore/Tiles.swift`](Core/Sources/ModerationCore/Tiles.swift) | `overlayFor`: what a tile shows for each state and action; the flags kept per publication; the words of the event list and the status line |
| [`App/Sources/CallModel.swift`](App/Sources/CallModel.swift) | Joins the room, handles `.moderation`, `.trackModerationStatus` and `.moderationStatus`, and rebuilds the tiles after every event |
| [`App/Sources/ContentView.swift`](App/Sources/ContentView.swift) | The join form, the grid of tiles with their caption, card or badge, the status line and the event list |
| [`Core/Sources/ModerationCore/TokenClient.swift`](Core/Sources/ModerationCore/TokenClient.swift) | Asks the token server for a token, and again when the SDK reconnects |
| [`App/project.yml`](App/project.yml), [`App/ModerationTiles.xcodeproj`](App/ModerationTiles.xcodeproj) | The Xcode project (generated from `project.yml` with XcodeGen): `purpleume-ios-sdk` at exactly 0.1.0-beta.4, `Core/` as a local package, and `TOKEN_SERVER` |
| [`App/Info.plist`](App/Info.plist) | The camera and microphone texts, the `audio` background mode, and the token server's address |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server with `GET /healthz` (your Mac, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need a Mac with Xcode 16 or later, an iPhone with iOS 17 or later (or the simulator, which has no camera but receives video), Node.js 20.6 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once. Turn on video moderation for the project and pick an action per category (`notify`, `blur`, `block` or `disconnect`); see [Moderation](https://purpleume.com/docs/moderation/).
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-events-ui-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open `App/ModerationTiles.xcodeproj` in Xcode, choose a simulator or your iPhone, and run. The simulator reaches the token server on your Mac at `http://127.0.0.1:3001`, the default. On an iPhone, set `TOKEN_SERVER` in `App/project.yml` to your Mac's address on the same Wi-Fi and run `xcodegen generate`, or change the build setting in Xcode; set your team under **Signing & Capabilities**.
4. Allow the camera and the microphone, enter the passcode, and tap **Join**. Join the same room (`moderation-demo`) from a second device or from a browser with the [`recipe-moderation-events-ui-vanilla`](../recipe-moderation-events-ui-vanilla/) example. With moderation on, each tile shows **Checked** once its video has been analysed.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-moderation-events-ui-swiftui/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **State and verdict.** Every `TrackPublication` has `moderation` (`.off`, `.clear`, `.flagged`, `.unavailable` or `.paused`). The category and the action of a flag come only with `RoomEvent.moderation(participant:publication:state:category:action:incidentId:reason:resumesAt:)`, so the model keeps the last flag per publication sid (`applyModeration`): `flagged` sets it, `clear`, `paused` and `resumed` drop it.
2. **What the tile shows.** `overlayFor` turns the state into one of three things. **blur**: the SDK already blurs every `VideoView` of the track (`ModerationOptions(autoBlur: true)`, the default), so the tile adds a caption, **Blurred: violence**. **block** and **disconnect**: the server stops the video and the SDK shows its placeholder, so the tile adds a card with the person's name and the reason. **notify**, **unavailable** (with fail mode `open`), **paused** and **clear**: the video plays, with a badge under it. Not analysed with fail mode `closed` is a card too, because the server withholds that video.
3. **Words stay sharp.** The caption and the card are SwiftUI views in a `ZStack` above the `TrackVideoView`, outside the blurred view, so they read clearly whatever happens to the video.
4. **The event list.** `.moderation` (flagged, cleared, paused, resumed, for every participant's tracks, your own included), `.trackModerationStatus` (one track not analysed, with a reason, or again) and `.moderationStatus` (moderation down or back for the room; a new `processedIn` is a fail-over) each add a line. The newest 100 are kept.
5. **One rebuild after every event.** `rebuild` makes one tile per camera publication from the room's state, you first, and publishes the array; tiles are `Identifiable` by publication sid.
6. **Your own video.** The status line reads `room.moderationStatus.available`, `localParticipant.videoModerated` and `localParticipant.unmoderatedReason` (`remote_not_allowed`, `region_none`): whether your video is analysed right now, and why not when your project asked for it.

## Before you go live

- **Staff records.** What users see is in the SDK; what staff review is on your server. Use the `moderation.flagged` webhook and the incidents of the REST API for that, as in the `moderation-admin` example. The `incidentId` of `.moderation` is the same id.
- **Before you joined.** A track flagged before you joined is `.flagged` without an event, so without a category. The tile then shows **Hidden by moderation** with the name only.
- **Paused moderation.** On the Free plan, moderation pauses when its monthly limit is used up; with fail mode `open` video then plays without being checked, and the tiles say **Not checked by moderation (paused)**. Decide what your app does with unchecked video.
- **What is checked.** Moderation checks video in the categories `sexual`, `violence` and `dangerous`. Audio and chat are not checked.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` and set `TOKEN_SERVER` to its `https://` address for your release build; never the API key secret or the passcode. `NSAllowsLocalNetworking` in `Info.plist` lets debug builds use plain `http://` to your Mac; remove it when you ship.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server at ...` | Start `npm run dev` in `server/`. On an iPhone, use your Mac's address in `TOKEN_SERVER`, or the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| **Your video is not checked by moderation** and no badges | Moderation is off for the project; turn it on in the dashboard |
| **Not checked by moderation right now** | That track is not analysed at the moment; the event list shows the reason |
| **Not checked by moderation (paused)** | The account's moderation is paused, for example the Free plan's monthly limit |
| `Camera: device_not_found` | The simulator has no camera, so it has no tile of its own; the others' tiles still show |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of the tile logic (the overlay per state, action and fail mode, the flags kept per publication, the event lines, the status line), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants). `Core/` uses Foundation only, so the Swift tests run on a Mac and on Linux. No request goes to purpleUMe. `ci.sh` runs both, and builds the server's image where Docker is installed. The app's log (subsystem `com.example.purpleume.recipe-moderation-events-ui-swiftui`) shows every moderation event. For a scripted run on the simulator, the launch arguments `-passcode <passcode> -room <room> -autoJoin YES` (with `xcrun simctl launch`) fill the form and join.

More: [documentation](https://purpleume.com/docs/), [iOS SDK](https://purpleume.com/docs/ios-sdk/), [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/).
