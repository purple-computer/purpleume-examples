# A responsive video grid in React Native

A grid that fits one person or many on a phone that rotates: the list measures its space with `onLayout`, `bestGrid` picks the column count that makes the 16:9 tiles largest, and a `FlatList` holds one `<VideoView>` per person. You stay first and everyone else in the order they came, people without video show initials, and when there are more people than fit, the tiles keep a minimum size and the list scrolls; views scrolled out of sight receive the lowest quality. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-grid-layout-react-native%2Fserver&project-name=recipe-grid-layout-react-native&repository-name=recipe-grid-layout-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/layout.ts`](src/layout.ts) | `bestGrid` (the column count, and when to scroll), `TileOrder` (a stable order), initials, and the visible tiles from the list |
| [`App.tsx`](App.tsx) | Joins with adaptive stream, makes a tile per person, lays them out in a `FlatList` with the chosen columns, and passes `visible` to each `VideoView` |
| [`src/token.ts`](src/token.ts) | Asks the token server for a token, and again with the seat when the SDK reconnects (`getToken`) |
| [`src/JoinForm.tsx`](src/JoinForm.tsx) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token that allows the camera and the microphone |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions; the activity handles rotation itself (`configChanges`) |
| [`Info.plist`](ios/GridLayout/Info.plist) | Why the app uses the camera and the microphone |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-grid-layout-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-grid-layout-react-native` folder:

   ```sh
   npm install
   ```

   Android emulator, or a phone on USB: forward its port 3001 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches the token server at `127.0.0.1:3001`.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. Allow the camera and microphone, enter your name and the passcode, and tap **Join**. To fill the grid, run the app on a second emulator or simulator with the same room. Use headphones or mute the speakers.

Rotate the emulator (Ctrl+Left or Ctrl+Right): two people sit one above the other in portrait and side by side in landscape.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-grid-layout-react-native/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it and the room), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant.
2. **A tile per participant.** The grid makes a tile for you and for everyone in `room.remoteParticipants`, so someone without a camera still has a place. A tile shows its `VideoView` when the camera publication has a track and is neither muted (`trackMuted`) nor paused by the server for bandwidth (`trackPaused` / `trackResumed`); otherwise it shows initials, with "paused" next to the name while the server holds the track back.
3. **The order.** `TileOrder` gives each identity a sequence number the first time it is seen: you are first, everyone else in the order they came. The number never changes, so tiles do not jump when somebody leaves.
4. **The layout.** The list's container reports its size in `onLayout`, which runs again after a rotation or a fold. `bestGrid(count, width, height)` tries every column count and keeps the one with the largest 16:9 tile that fits. `FlatList` cannot change `numColumns` in place, so the list's `key` includes the column count and a new list replaces the old one when it changes.
5. **More people than fit.** When even the best tile would be narrower than 140 points, `bestGrid` keeps tiles at that width, as many columns as fit, and the list scrolls instead of shrinking the video to stamps.
6. **What is received.** `Room.connect(..., { adaptiveStream: true })` lets each `VideoView`'s height pick the simulcast layer the server sends for it. `onViewableItemsChanged` reports the tiles on screen, and each `VideoView` gets `visible={...}`: a tile scrolled out of sight receives the lowest layer. The callback is kept in a ref, because `FlatList` does not accept a new one between renders.
7. **Moderation.** React Native cannot blur a video view. A flagged or withheld track is covered in its `VideoView`; `renderCover` draws "Hidden by moderation" instead of the default black.

## Before you go live

- **Battery.** A simulcast camera from React Native is encoded in software as VP8. For one-to-one calls, `publishCamera({ simulcast: false })` uses the hardware H.264 encoder where the device has one. In a grid, receiving many videos costs more than sending one, which is what `visible` and adaptive stream are for.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and put its `https://` address in `TOKEN_SERVER` in [`src/token.ts`](src/token.ts). Put the address in the app, never the API key secret or the passcode.
- **Plain HTTP.** `http://` to `127.0.0.1` works here because React Native allows clear text in debug builds on Android, and `NSAllowsLocalNetworking` allows it on iOS. Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On Android, run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts or the cable is unplugged |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| Every tile shows initials in the iOS Simulator | The simulator has no camera. The others' video shows; run on an emulator or a phone to send yours |
| A tile says **paused** | The server holds that camera back because your downlink cannot carry everything; it comes back by itself |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` in an Android build on Windows | The native build nests deep folders. Clone the repository into a short folder such as `C:\src` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the grid logic (one person, portrait and landscape, the tile fits the box, scrolling past the minimum width, the stable order, initials, the visible tiles), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the grants, `GET /healthz`). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests, and `bash ci.sh` runs all of it.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [simulcast and bandwidth](https://purpleume.com/docs/simulcast/).
