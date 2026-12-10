# Car walkarounds in React Native

Live car walkarounds with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native). The salesperson signs in on the phone, makes a walkaround for a vehicle and sends its link to the buyer. During the walkaround the app sends the phone's rear camera and microphone while the salesperson circles the car. The buyer opens the link in a browser, watches, talks with the microphone and taps requests (Tires, Interior, Engine bay, Odometer) that appear on the salesperson's screen as large prompts. A coloured indicator tells the salesperson when the lot's signal is weak, and the dealership server logs when each walkaround started and finished from purpleUMe's webhooks. The server in `server/` signs the sessions, the links and the tokens; the API key secret never reaches the app or the browser.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of walkarounds with one buyer a month during the beta** (two participants, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=car-walkaround%2Fserver&project-name=car-walkaround-server&repository-name=car-walkaround-server&env=PURPLEUME_API_SECRET,SALES_PASSCODE,PURPLEUME_WEBHOOK_SECRET&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20salespeople%2C%20and%20the%20signing%20secret%20of%20your%20webhook%20endpoint%20(whsec_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server and the buyer's page, and asks for three values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. Nothing is stored: sessions and walkarounds are signed strings.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The salesperson's screens: sign-in, new walkaround, the link to share, the call with the rear camera, the buyer's prompts, the signal indicator, flip, mute and end |
| [`src/requests.ts`](src/requests.ts) | The requests a buyer can make, the prompts on the screen (newest three, gone after eight seconds) and the indicator's colour |
| [`src/api.ts`](src/api.ts) | The server's routes, with the salesperson's session as `Authorization: Bearer` |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`server/public/index.html`](server/public/index.html) | The buyer's page: joins from the link with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), shows the car, publishes the microphone, sends requests |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: sign-in, new walkaround, join from the link, token, end, webhooks |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens by role (`maxResolution: '720p'`; the buyer sends the microphone only) and closing the room |
| [`server/lib/webhooks.ts`](server/lib/webhooks.ts) | Checks the signature on the raw body and logs `room.started` and `room.finished` of walkaround rooms |
| [`server/lib/seal.ts`](server/lib/seal.ts) | Sessions and walkarounds as signed strings, with a key derived from the API key secret |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155, a native module, so it does not run in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/car-walkaround/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `SALES_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001.
3. In another terminal, install the app from the `car-walkaround` folder:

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

4. In the app, type your name and the sales passcode, then a vehicle, and tap **Create**. The app shows the walkaround's link.
5. Open the link in a browser on your computer, type a name and tap **Join**. In the app, tap **Start walkaround** and allow the camera and the microphone: the browser shows the phone's camera. In the browser, tap **Tires**: the app shows **Show the tires** over the camera. Use headphones or mute the speakers.

The emulator's rear camera shows a virtual room you can walk through with the keyboard. The iOS Simulator has no camera: the buyers see no picture from it.

## How it works

1. **Walkarounds without a database.** `POST /api/walkarounds` makes a room name (`walk-` and 12 random hex digits) and seals it with the vehicle into a signed string with a 48-hour expiry. The link is the server's address with that string after the `#`, so it stays out of server logs. In your application, the walkaround is an appointment with its salesperson and buyer.
2. **Sessions.** The salesperson signs in with a name and `SALES_PASSCODE`, and the buyer joins from the link with a name. Each gets a session signed by the server, with an identity the server made, and sends it back as `Authorization: Bearer` for a token.
3. **Tokens by role.** `AccessToken.mint` signs both locally with `maxResolution: '720p'`. The salesperson may publish the camera and the microphone, and receives messages without sending any (`message: false`). The buyer may publish the microphone only and send messages: the only video in the room is the car, the browser never asks the buyer for a camera, and the buyer's data use stays low.
4. **The rear camera.** `publishCamera({ facingMode: 'environment' })` starts the back camera at 720p as simulcast, so a buyer on a weak connection receives a smaller layer. **Flip** turns to the front camera for a hello.
5. **Requests.** A button on the buyer's page sends its id with `room.sendMessage(id, { topic: 'request', to: salesperson })`. The app looks the id up in its own list and shows that text, so a buyer cannot put words on the salesperson's screen; unknown ids are dropped. Prompts stay eight seconds, newest on top.
6. **The signal.** The app follows `connectionQuality` for its own connection, and `reconnecting` / `reconnected`. The SDK reconnects by itself and asks the server for a fresh token (`getToken`), so the call goes on after a dead spot on the lot.
7. **The log.** In the dashboard, add a webhook endpoint for `https://<your server>/api/webhooks` with the events `room.started` and `room.finished`. The server checks the `Purpleume-Signature` header on the raw body with `verifyWebhookRequest` and logs the start and the end (with its duration) of rooms named `walk-...`. **End** asks the server to close the room (`rooms.close`), which ends the call for the buyer too.

## Before you go live

- **Your sign-in and appointments.** The sales passcode stands in for your accounts, and anyone with a walkaround link can watch. Store appointments with their salesperson and buyer, check the salesperson in `POST /api/walkarounds` and the buyer (an invitation per appointment, or their account) in `POST /api/walkarounds/join`.
- **The log.** Write the start and the end to the lead in your CRM instead of the server's log. Deliveries can repeat: de-duplicate on `event.id`.
- **The server's address.** Deploy `server/`, then put its `https://` address in `src/config.ts` and build the app again. Plain `http://` to `127.0.0.1` works in debug builds only; remove `NSAllowsLocalNetworking` from `ios/CarWalkaround/Info.plist` before you ship.
- **Keep the screen on and the app open.** The camera stops when the phone locks or the app goes to the background.
- **Resolution.** 720p is the usual choice. `maxResolution: '1080p'` (Business plan and above) helps buyers read the paint and the tire sidewalls; change it in every token of the room.
- **Release builds** need your own signing key on Android and your team on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts.
- **Spending limit.** Set one in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Check that `npm run dev` is running, and run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `SALES_PASSCODE` of the server |
| `this link is not valid any more` | Links last 48 hours, and a link from a server with another API key secret does not work. Make a new walkaround |
| The request buttons stay grey | They work while messages are connected; wait a moment after joining |
| Webhooks answer 401 | `PURPLEUME_WEBHOOK_SECRET` must be the signing secret of that endpoint (`whsec_...`) |
| The browser shows `Waiting for the salesperson's camera` | Tap **Start walkaround** in the app and allow the camera |
| No sound in the browser | Click **Play sound**: browsers start sound only after a click on the page |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's requests to the server, the prompts (unknown ids dropped, the newest three, expiry) and the indicator, and of the server: the passcode, walkarounds only for salespeople, the salesperson's token (camera and microphone, receives messages, 720p) and the buyer's (microphone and messages, the same room), changed or expired links refused, closing the room, and the webhooks (signed events logged, other rooms skipped, bad signatures refused). No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with both type checks and the server's build.

More: [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/).
