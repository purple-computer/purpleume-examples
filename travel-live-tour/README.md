# Ticketed live tours in React Native

A guide streams a walking tour from a phone to viewers who bought a ticket, with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native). One app has both sides. The guide signs in, makes a tour, hands out tickets as links and goes live with the rear camera and the microphone, seeing how many watch and the state of the signal. A viewer opens a ticket link (the app opens) or pastes it, types a name and watches; viewers chat and send requests from a fixed list ("Turn left", "Show the menu") that the guide sees highlighted. When the guide ends the tour, every viewer sees the end screen. The server in `server/` signs the sessions, the tours, the tickets and the tokens; the API key secret never reaches the app.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours of tours with a guide and 24 viewers a month during the beta** (720p, video not moderated), and the free allowance alone about 27 hours after it. Each viewer counts as a participant. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=travel-live-tour%2Fserver&project-name=travel-live-tour-server&repository-name=travel-live-tour-server&env=PURPLEUME_API_SECRET,GUIDE_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20guides&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server and asks for two values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. Nothing is stored: sessions, tours and tickets are signed strings.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Both sides. Guide: sign-in, new tour, tickets, and the live screen with the rear camera, the number watching, the signal, the chat with the requests and end. Viewer: the ticket (from the link or pasted) and a name, and the tour with the guide's video, the chat, the request buttons and leave |
| [`src/live.ts`](src/live.ts) | The ticket from a link or pasted text, the requests, the chat's lines and the signal indicator |
| [`src/api.ts`](src/api.ts) | The server's routes for both sides, with the session as `Authorization: Bearer` |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: guide sign-in, new tour, a ticket, redeeming a ticket, token, end |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens by role (`maxResolution: '720p'`; viewers publish nothing and send messages) and closing the room |
| [`server/lib/seal.ts`](server/lib/seal.ts) | Sessions, tours and tickets as signed strings, with a key derived from the API key secret |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155, a native module, so it does not run in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/travel-live-tour/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `GUIDE_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001.
3. In another terminal, install the app from the `travel-live-tour` folder:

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

4. On one device, tap **I am a guide**, sign in with a name and the guide passcode, type a title and tap **Create tour**. Tap **Ticket for a viewer** and send the link (or copy it), then tap **Go live** and allow the camera and the microphone.
5. On a second device or simulator, open the ticket link, or paste it in the app with a name, and tap **Watch**. On an emulator: `adb shell am start -d "<link>"`. The viewer sees the guide's camera. Type a message or tap **Turn left**: it appears in the guide's chat, the request highlighted.

The emulator's rear camera shows a virtual room you can walk through with the keyboard. The iOS Simulator has no camera: the viewers see no picture from it.

## How it works

1. **Tours and tickets without a database.** `POST /api/tours` makes a room name (`live-` and random hex digits) and seals it with the title. `POST /api/tickets` seals the tour's room with a ticket number into a ticket; the link is `livetour://ticket#` and the ticket, and the app is registered for the scheme in `AndroidManifest.xml` and `Info.plist`. In your application, your shop issues tickets after the payment.
2. **One identity per ticket.** Redeeming a ticket gives a session whose identity comes from the ticket's number (`viewer-<number>`). A ticket used on a second phone joins as the same participant and takes the place of the first, so a shared ticket does not add viewers.
3. **Tokens by role.** `AccessToken.mint` signs both locally with `maxResolution: '720p'`. The guide may publish the camera and the microphone and send messages. Viewers publish nothing (`publish: false`) and send messages, so the app never asks them for a camera or a microphone.
4. **The rear camera.** `publishCamera({ facingMode: 'environment' })` starts the back camera at 720p and as simulcast, so a viewer on a weak connection receives a smaller layer.
5. **Chat and requests.** Both are messages: `room.sendMessage(text, { topic: 'chat' })` and `room.sendMessage(id, { topic: 'request' })`. A request carries only its id; the guide's app shows its own text for it, so a viewer cannot put other words in the highlighted line. Your own messages do not come back, so the app adds them itself.
6. **The signal.** The guide's app follows `connectionQuality` for its own connection and `reconnecting` / `reconnected`. On a tram or in an indoor market, the SDK reconnects by itself and asks the server for a fresh token (`getToken`).
7. **The end.** **End** asks the server to close the room (`rooms.close`); every viewer gets `disconnected` with the reason `room_closed` and sees the end screen.

## Before you go live

- **Your sign-in and your shop.** The guide passcode stands in for your accounts, and the guide hands out tickets here. Issue tickets from your shop after the payment, store them with the buyer, and refuse refunded ones in `POST /api/tickets/redeem`.
- **Links that open the app.** A custom scheme opens the app only where it is installed. For links that open your store page when the app is missing, use Android App Links and iOS Universal Links on your own domain.
- **Room size.** The guide and every viewer count: the Free plan allows 10 per room, Pro 25 and Business 100. For a larger audience, see the [live-stage](../live-stage/) example.
- **The chat.** Messages are not stored. Filter words and let the guide remove viewers (REST API `participants.remove`) for an open audience.
- **The server's address.** Deploy `server/`, then put its `https://` address in `src/config.ts` and build the app again. Plain `http://` to `127.0.0.1` works in debug builds only; remove `NSAllowsLocalNetworking` from `ios/LiveTour/Info.plist` before you ship.
- **Keep the screen on.** A phone that locks during a tour stops its camera. Keep the guide's screen awake while the tour runs, and keep the app in the foreground.
- **Release builds** need your own signing key on Android and your team on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts.
- **Spending limit.** Set one in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Check that `npm run dev` is running, and run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `GUIDE_PASSCODE` of the server |
| `Paste the whole ticket link.` | Paste the link from the guide, all of it |
| A ticket is refused | Tickets last a week from when they were made, and a ticket from a server with another API key secret does not work. Ask the guide for a new one |
| The viewer sees `waiting for the guide` | Tap **Go live** on the guide's phone and allow the camera |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's ticket reading, requests, chat lines, signal and requests for both sides, and of the server: tours and tickets only for guides, the guide's token (camera, microphone, messages, 720p) and the viewer's (nothing to publish, messages, the same room), one identity per ticket, changed or expired tickets refused, and the end only for the guide. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with both type checks and the server's build.

More: [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
