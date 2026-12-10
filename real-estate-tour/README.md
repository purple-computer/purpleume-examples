# Property tours in React Native

Remote property viewings with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native). The agent signs in on the phone, makes a tour for an address and sends its link to the buyers. During the tour the app sends the phone's rear camera and microphone, and the agent taps room labels (Kitchen, Bedroom, Balcony) that appear on the buyers' screens. Buyers open the link in a browser, type a name and watch; they talk with their microphone, so the screen stays on the property. A banner tells the agent when the signal is weak, and the tour ends with who watched and for how long. The server in `server/` signs the sessions, the tour links and the tokens; the API key secret never reaches the app or the browser.

**On the Pro plan, the free allowance and the beta credit cover about 460 hours of tours with an agent and two buyers a month during the beta** (720p, video not moderated), and the free allowance alone about 230 hours after it. Each buyer counts as a participant. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=real-estate-tour%2Fserver&project-name=real-estate-tour-server&repository-name=real-estate-tour-server&env=PURPLEUME_API_SECRET,AGENT_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20agents&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server and the buyer's page, and asks for two values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. Nothing is stored: sessions and tours are signed strings.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The agent's screens: sign-in, new tour, the link to share, the tour with the rear camera, flip, room labels, the signal banner, mute, end, and the summary |
| [`src/api.ts`](src/api.ts) | The server's routes, with the agent's session as `Authorization: Bearer` |
| [`src/tour.ts`](src/tour.ts) | The room labels, the signal banner's text and who watched for how long |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`server/public/index.html`](server/public/index.html) | The buyer's page: joins from the link with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), shows the agent's camera and the room label, publishes the microphone |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: agent sign-in, new tour, join from the link, token, end |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens by role (`maxResolution: '720p'`; buyers send the microphone only) and closing the room |
| [`server/lib/seal.ts`](server/lib/seal.ts) | Sessions and tours as signed strings, with a key derived from the API key secret |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155, a native module, so it does not run in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/real-estate-tour/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `AGENT_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001.
3. In another terminal, install the app from the `real-estate-tour` folder:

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

4. In the app, type your name and the agent passcode, then an address, and tap **Create tour**. The app shows the tour's link.
5. Open the link in a browser on your computer, type a name and tap **Join the tour**. In the app, tap **Start tour** and allow the camera and the microphone: the browser shows the phone's camera. Tap **Kitchen** and the label appears over the video in the browser. Use headphones or mute the speakers.

The emulator's rear camera shows a virtual room you can walk through with the keyboard. The iOS Simulator has no camera: the buyers see no picture from it.

## How it works

1. **Tours without a database.** `POST /api/tours` makes a room name (`tour-` and 12 random hex digits) and seals it with the address into a signed string with a 48-hour expiry. The link is the server's address with that string after the `#`, so it stays out of server logs. In your application, tours come from your bookings.
2. **Sessions.** The agent signs in with a name and `AGENT_PASSCODE`, and a buyer joins from the link with a name. Each gets a session signed by the server, with an identity the server made, and sends it back as `Authorization: Bearer` for a token.
3. **Tokens by role.** `AccessToken.mint` signs both kinds locally with `maxResolution: '720p'`. The agent may publish the camera and the microphone and send messages. Buyers may publish the microphone only, with `message: false`: they talk, nobody can push a camera onto the agent's tour, and the browser never asks them for one. The role travels in the token's metadata, so the buyer's page knows whose camera to show.
4. **The rear camera.** `publishCamera({ facingMode: 'environment' })` starts the back camera, at 720p and as simulcast, so a buyer on a weak connection receives a smaller layer. **Flip** unpublishes the camera and publishes the other one, for introductions.
5. **Room labels.** A tap sends the label with `room.sendMessage(label, { topic: 'label' })`. The buyer's page shows labels from the agent only (from the sender's metadata) and as text. A buyer who joins later gets the current label sent to them alone (`to`); the server holds it until their messages are connected.
6. **The signal.** The app follows `connectionQuality` for its own connection and `reconnecting` / `reconnected`. In a lift or a basement the SDK reconnects by itself and asks the server for a fresh token (`getToken`), so the banner tells the agent to keep walking rather than ending the tour.
7. **The end.** **End tour** asks the server to close the room (`rooms.close`); every buyer sees that the tour ended. The app counts who watched and for how long from `participantJoined` and `participantLeft`.

## Before you go live

- **Your sign-in and bookings.** The agent passcode stands in for your accounts, and anyone with a tour link can watch. Store tours with their agent and invited buyers, check the agent in `POST /api/tours` and the buyer (an invitation per buyer, or their account) in `POST /api/tours/join`.
- **The server's address.** Deploy `server/`, then put its `https://` address in `src/config.ts` and build the app again. Plain `http://` to `127.0.0.1` works in debug builds only; remove `NSAllowsLocalNetworking` from `ios/PropertyTour/Info.plist` before you ship.
- **Keep the screen on.** A phone that locks during a tour stops its camera. Keep the screen awake while a tour runs (for example with a keep-awake module), and keep the app in the foreground.
- **Room size.** The agent and every buyer count: the Free plan allows 10 per room, Pro 25 and Business 100.
- **Release builds** need your own signing key on Android and your team on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts.
- **Spending limit.** Set one in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Check that `npm run dev` is running, and run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `AGENT_PASSCODE` of the server |
| `this tour link is not valid any more` | Tour links last 48 hours, and a link from a server with another API key secret does not work. Make a new tour |
| The browser shows `Waiting for the agent's camera` | Tap **Start tour** in the app and allow the camera |
| No sound in the browser | Click **Play sound**: browsers start sound only after a click on the page |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's requests (the session in a header, errors with the server's message), the signal banner and the attendance count, and of the server: the passcode, tours only for agents, the agent's token (camera, microphone, messages, 720p) and the buyer's (microphone only, no messages, the same room), changed or expired links refused, and closing the room. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with both type checks and the server's build.

More: [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
