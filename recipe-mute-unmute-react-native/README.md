# Mute and camera-off controls in React Native

A React Native call screen with a microphone button and a camera button, and a tile for everyone that shows "Mic off" when they are muted and their initials when their camera is off. A host, who joins with a second passcode, long-presses someone's tile to mute their microphone or camera from the server; that person's app says so and cannot unmute until the host allows it again. While the app is in the background, your camera is muted, so the others see a camera-off tile instead of a frozen picture. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a token server in `server/` signs the tokens and calls the REST API for the host.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-mute-unmute-react-native%2Fserver&project-name=recipe-mute-unmute-react-native&repository-name=recipe-mute-unmute-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20two%20different%20passcodes%20of%20at%20least%2012%20characters%2C%20for%20guests%20and%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The join form and the call: `toggle()` mutes your own track, `hostMute()` asks the server to mute someone else, an `AppState` listener mutes the camera in the background |
| [`src/tileState.ts`](src/tileState.ts) | What a tile and a button show, from the publications' muted state, and `BackgroundCamera`, which remembers whether the camera was on |
| [`src/tokenClient.ts`](src/tokenClient.ts) | Asks the token server for a token, and calls `/api/mute` for a host |
| [`src/config.ts`](src/config.ts) | The address of the token server |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode (guest or host) and signs the token with `@purpleume/server` |
| [`server/lib/mute.js`](server/lib/mute.js) | `POST /api/mute`: checks the host passcode and calls `participants.mute` of the REST API |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-mute-unmute-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose two different passcodes of at least 12 characters: `CALL_PASSCODE` for guests and `HOST_PASSCODE` for hosts. Then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-mute-unmute-react-native` folder and start it:

   ```sh
   npm install
   npm run android
   ```

   For iOS, install the pods once, then start the app:

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; [`src/config.ts`](src/config.ts) picks the right one.

4. Join once with the host passcode and once, on a second emulator or phone, with the guest passcode, in the same room. Use headphones or mute the speakers. On the host's screen, long-press the guest's tile.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-mute-unmute-react-native/server`, and add `PURPLEUME_API_SECRET`, `CALL_PASSCODE` and `HOST_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with a passcode in the `Authorization` header. With `HOST_PASSCODE` the server makes a `host-...` identity and answers `host: true`; with `CALL_PASSCODE` a `user-...` identity. Both tokens allow the camera and the microphone. The answer carries a seat that the app sends back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant, with the same role.
2. **Your own buttons.** `room.localParticipant.setMuted(publication, muted)` mutes or unmutes your microphone or camera. A muted track stays published and sends nothing, and the others get `trackMuted`. Each button reads its publication, so it shows the state whoever changed it, and its `accessibilityLabel` says what a tap does.
3. **The tiles.** The call re-renders after the room's events and reads `room.remoteParticipants`. For each participant, the microphone publication's `muted` gives "Mic off", and the camera's `muted`, or no camera track yet, gives the initials. The tile's `accessibilityLabel` says "microphone off, camera on" for TalkBack and VoiceOver.
4. **A host mutes someone.** The host's long press opens a menu, which sends `POST /api/mute` with `{ room, identity, source, muted }` and the host passcode. The server checks the passcode and calls `participants.mute(room, identity, { muted, sources: [source] })`. Everyone's tile changes when the room reports `trackMuted`.
5. **Being muted by the host.** The muted person's app sees `mutedByServer` on its own publication and says "The host muted your microphone." While it lasts, `setMuted(publication, false)` rejects with `forbidden` and changes nothing. A mute from the server holds for that identity and source until the room closes, even across a new publish or a rejoin; only the server lifts it, here with **Allow the microphone** in the host's menu (`muted: false`). A track you muted yourself stays muted when the host lifts theirs (`mutedByPublisher`).
6. **The background.** Android and iOS stop the camera while the app is in the background, and the SDK starts it again on return. Meanwhile the others would see the last picture. On `AppState` `background`, the app mutes the camera if it was on, and on `active` turns it on again; a camera you had turned off stays off. The microphone stays on.

## Before you go live

- **Sign-in and roles.** The two passcodes stand in for your sign-in: anyone who knows the host passcode can mute everyone. Replace them with your own authentication, and keep who is a host of which room in your own records; check it in `server/lib/mute.js`.
- **The server address.** Deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Put the address there, never the API key secret or a passcode. Plain `http://` to your computer works because Android allows it in debug builds and `NSAllowsLocalNetworking` allows it on iOS; remove `NSAllowsLocalNetworking` before you ship.
- **Keep a record.** `/api/mute` logs who was muted, where and when; store that in your database if your hosts need to see it later.
- **Audio in the background.** To keep the microphone running with the screen locked, add the `audio` background mode on iOS and a foreground service with the microphone type on Android.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` in `src/config.ts` to the deployed address |
| `Token server: wrong passcode` | Enter `CALL_PASSCODE` or `HOST_PASSCODE` of `server/.env` |
| `set CALL_PASSCODE and HOST_PASSCODE ...` | Fill in both, at least 12 characters each and not the same, and restart the server |
| A long press does nothing | Only a host's app opens the menu: join with `HOST_PASSCODE` (the title says "(host)") |
| `Token server: only a host can mute people` | The app joined with the guest passcode |
| `Token server: not in the room` | That person left before the request arrived |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` when building on Windows | Clone into a short folder such as `C:\src`, or map this folder to a drive letter with `subst` and build from there |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the tile and button state (`tileState`, initials, a mute from the server, the camera in the background), of the token requests in the app, of the token server (guest and host passcodes, the seat keeps the role) and of `/api/mute` (only a host, one source of one participant, bad bodies, someone who is not in the room), with the REST client replaced by a fake. `npm run typecheck` checks the app and the tests; `ci.sh` runs all of them.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [REST API](https://purpleume.com/docs/api/).
