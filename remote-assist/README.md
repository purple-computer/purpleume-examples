# Remote expert assistance in React Native

A field technician shows a machine to a remote expert with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native). The technician signs in on the phone, types the work order and taps **Call expert**: the app sends the rear camera and the microphone. Experts sign in on a web console that lists the calls with a technician in them, join one, talk, and draw arrows and circles on the video. The marks appear over the technician's camera picture in the same place, fade after a few seconds, and the technician answers **Got it**. Either side ends the call. The server in `server/` serves the console, lists the calls and signs the sessions and the tokens; the API key secret never reaches the app or the browser.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of calls with a technician and an expert a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=remote-assist%2Fserver&project-name=remote-assist-server&repository-name=remote-assist-server&env=PURPLEUME_API_SECRET,TECH_PASSCODE,EXPERT_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20passcodes%20of%2012%20or%20more%20characters%20for%20technicians%20and%20experts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server and the expert's console, and asks for three values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. Nothing is stored: sessions and calls are signed strings, and the list of calls comes from the purpleUMe REST API.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The technician's screens: sign-in, the work order, and the call with the rear camera, the expert's marks over it, **Got it**, mute and end |
| [`src/marks.ts`](src/marks.ts) | Reading a mark, placing it on the picture where the expert drew it (the same aspect ratio, without the black bars), and fading it |
| [`src/api.ts`](src/api.ts) | The server's routes, with the technician's session as `Authorization: Bearer` |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`server/public/index.html`](server/public/index.html) | The expert's console with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc): sign-in, the open calls, the technician's video, drawing arrows (drag) and circles (click), clear, the technician's answers, mute, end |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: sign-in for both roles, a new call, the open calls, token, end |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens by role (`maxResolution: '720p'`; experts send the microphone only), the open calls from the REST API, closing the room |
| [`server/lib/seal.ts`](server/lib/seal.ts) | Sessions and calls as signed strings, with a key derived from the API key secret |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155, a native module, so it does not run in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/remote-assist/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose passcodes of at least 12 characters as `TECH_PASSCODE` and `EXPERT_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001.
3. In another terminal, install the app from the `remote-assist` folder:

   ```sh
   npm install
   ```

   Android emulator: forward the emulator's port 3001 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches your computer directly.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. In the app, sign in with a name and the technician passcode, type a work order and tap **Call expert**. Allow the camera and the microphone.
5. Open http://127.0.0.1:3001 in a browser, sign in with the expert passcode and click **Join** next to the call. The console shows the phone's camera. Drag on the picture to draw an arrow, click to draw a circle: it appears on the phone. Tap **Got it** in the app and the console shows the answer. Use headphones or mute the speakers.

The emulator's rear camera shows a virtual room you can walk through with the keyboard. The iOS Simulator has no camera: the console sees no picture from it.

## How it works

1. **Calls without a database.** `POST /api/calls` makes a room name (`assist-` and random hex digits) and seals it with the work order into a signed string the app sends back for its token. In your application, check that the technician is assigned to the work order.
2. **The expert's list.** `POST /api/calls/open` lists the rooms starting with `assist-` with the REST API (`rooms.listAll`, `participants.list`) and keeps those with a technician in them, from the participants' metadata. Each comes with a sealed call for the expert's token.
3. **Tokens by role.** `AccessToken.mint` signs both locally with `maxResolution: '720p'`. The technician may publish the camera and the microphone; the expert the microphone only. Both send messages. The role and the work order travel in the token's metadata.
4. **The rear camera, hands free.** `publishCamera({ facingMode: 'environment' })` starts the back camera at 720p. The technician talks through the microphone and needs a hand only for **Got it**.
5. **Marks in the same place.** The console draws on the video's picture without the black bars and sends each mark as fractions of the frame with its aspect ratio: `room.sendMessage(JSON.stringify(mark), { topic: 'annotate' })`. The app places it on its own preview with the same aspect ratio (`objectFit="contain"`), whatever the screen size. Marks fade after 8 seconds; **Clear** removes them.
6. **Got it.** The technician's answer is a message on the `ack` topic with the newest mark's id; the console shows it next to that mark.
7. **Reconnects.** The SDK reconnects by itself and asks the server for a fresh token (`getToken`). The console sends the marks still on screen again after `reconnected`.
8. **The end.** **End call** on either side asks the server to close the room (`rooms.close`).

## Before you go live

- **Your sign-in and work orders.** The passcodes stand in for your accounts, and every expert sees every open call. Store calls with their work order, check the technician in `POST /api/calls`, and show each expert the calls of their team in `POST /api/calls/open`.
- **The list at scale.** Listing rooms with the REST API suits a few dozen calls. With more, keep the open calls in your database from [webhooks](https://purpleume.com/docs/webhooks/) (`room.started`, `participant.joined`, `room.finished`).
- **The server's address.** Deploy `server/`, then put its `https://` address in `src/config.ts` and build the app again. Plain `http://` to `127.0.0.1` works in debug builds only; remove `NSAllowsLocalNetworking` from `ios/RemoteAssist/Info.plist` before you ship.
- **Keep the screen on.** A phone that locks during a call stops its camera. Keep the screen awake while a call runs, and keep the app in the foreground.
- **Release builds** need your own signing key on Android and your team on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts.
- **Spending limit.** Set one in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Check that `npm run dev` is running, and run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `TECH_PASSCODE` in the app and the `EXPERT_PASSCODE` on the console |
| The console lists no call | Tap **Call expert** in the app first, then click **Refresh** |
| `this call is not valid any more` | Calls last 12 hours, and a call from a server with another API key secret does not work. Start a new call |
| A mark appears in another place on the phone | Keep the app's preview at `objectFit="contain"`: with `cover`, part of the picture is cut off |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's marks (reading, refusing bad ones, the picture's place without the black bars, arrows and circles in pixels, fading and clear) and requests, and of the server: the passcodes, calls only for technicians and the list only for experts, both tokens (camera for technicians, microphone for experts, messages, 720p, the same room), changed calls refused, and closing the room. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with both type checks and the server's build.

More: [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
