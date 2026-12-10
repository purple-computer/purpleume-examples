# Video claim inspections in React Native

Remote damage inspections with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native). The adjuster signs in on a web console, makes an inspection for a claim number and sends the customer a link. The link opens the app (or the customer pastes it there); the app says why it needs the camera, then sends the phone's rear camera and microphone. The adjuster talks with the customer, sends guidance that appears as large text on the phone ("Show the serial plate"), and captures still frames of the received video for the claim file. The adjuster ends the inspection and the app returns to its start screen. The server in `server/` serves the console and signs the sessions, the inspection codes and the tokens; the API key secret never reaches the app or the browser.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of inspections a month during the beta** (an adjuster and a customer, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=insurance-video-inspection%2Fserver&project-name=insurance-video-inspection-server&repository-name=insurance-video-inspection-server&env=PURPLEUME_API_SECRET,ADJUSTER_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20adjusters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server and the adjuster's console, and asks for two values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. Nothing is stored: sessions and inspection codes are signed strings.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The customer's screens: the code (from the link or pasted), why the camera is needed, the declined screen with a way to the settings, and the inspection with the rear camera, the adjuster's small window, the guidance, flip, mute and leave |
| [`src/inspection.ts`](src/inspection.ts) | The code from a link or pasted text, the guidance as one line of text, and the note about a weak connection |
| [`src/api.ts`](src/api.ts) | The server's routes, with the customer's session as `Authorization: Bearer` |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`server/public/index.html`](server/public/index.html) | The adjuster's console with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc): sign-in, new inspection, the link, the customer's video and connection, guidance buttons and your own words, capture, end |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: adjuster sign-in, new inspection, join with the code, token, end |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens by role (`maxResolution: '720p'`; only the adjuster sends messages) and closing the room |
| [`server/lib/seal.ts`](server/lib/seal.ts) | Sessions and inspection codes as signed strings, with a key derived from the API key secret |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155, a native module, so it does not run in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/insurance-video-inspection/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `ADJUSTER_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001.
3. In another terminal, install the app from the `insurance-video-inspection` folder:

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

4. Open http://127.0.0.1:3001 in a browser, sign in with a name and the adjuster passcode, type a claim number and click **New inspection**. The console shows the link for the customer.
5. Open the link on the phone, or paste it in the app, and tap **Start inspection**, then **Allow camera and microphone**. On an emulator: `adb shell am start -d "<link>"`. In the console, click **Start inspection**: the console shows the phone's camera. Click **Show the serial plate** and the text appears on the phone; click **Capture** to save a frame. Use headphones or mute the speakers.

The emulator's rear camera shows a virtual room you can walk through with the keyboard. The iOS Simulator has no camera: the console sees no picture from it.

## How it works

1. **Inspections without a database.** `POST /api/inspections` makes a room name (`claim-`, the claim number and random hex digits) and seals it with the claim number into a signed string with a 72-hour expiry. The link is `videoinspection://inspection#` and that string; the app is registered for the scheme in `AndroidManifest.xml` and `Info.plist`. In your application, check that the claim is assigned to the adjuster, and send the link the way you reach your customers.
2. **Sessions.** The adjuster signs in with a name and `ADJUSTER_PASSCODE`; the customer's app sends the code and gets a session with an identity the server made. Each sends its session back as `Authorization: Bearer` for a token.
3. **Tokens by role.** `AccessToken.mint` signs both locally with `maxResolution: '720p'`. Both may publish the camera and the microphone; only the adjuster may send messages, so the guidance on the phone comes from the adjuster alone.
4. **Asking for the camera.** The app explains first, then asks. If the customer declines, a screen says what the camera is for and opens the app's settings (`Linking.openSettings()`).
5. **The rear camera.** `publishCamera({ facingMode: 'environment' })` starts the back camera at 720p. **Flip** switches to the front camera and back.
6. **Guidance.** The console sends `room.sendMessage(text, { topic: 'guide', to: customer })`. The app shows it as large text for 12 seconds, as plain text of one line.
7. **Snapshots.** **Capture** draws the received video on a canvas and makes a JPEG at the size it arrives. In your application, upload it to the claim file.
8. **The connection.** The app follows `connectionQuality` and `reconnecting` / `reconnected` and tells the customer to move nearer to the Wi-Fi router. The SDK reconnects by itself and asks the server for a fresh token (`getToken`).
9. **The end.** **End inspection** asks the server to close the room (`rooms.close`); the app shows that the inspection ended.

## Before you go live

- **Your sign-in and claims.** The adjuster passcode stands in for your staff sign-in, and anyone with an inspection link can join it. Store inspections with their claim and adjuster, check the adjuster in `POST /api/inspections` and the customer (one link per customer, or their account) in `POST /api/inspections/join`.
- **Links that open the app.** A custom scheme opens the app only where it is installed. For links that open a web page when the app is missing, use Android App Links and iOS Universal Links on your own domain.
- **Snapshots and their storage.** Store captures with the claim, and tell the customer in your privacy notice that the adjuster may save frames.
- **Sharper snapshots.** Snapshots are frames of the received video. `maxResolution: '1080p'` (Business plan and above) gives sharper ones.
- **The server's address.** Deploy `server/`, then put its `https://` address in `src/config.ts` and build the app again. Plain `http://` to `127.0.0.1` works in debug builds only; remove `NSAllowsLocalNetworking` from `ios/VideoInspection/Info.plist` before you ship.
- **Release builds** need your own signing key on Android and your team on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts.
- **Spending limit.** Set one in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Check that `npm run dev` is running, and run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `ADJUSTER_PASSCODE` of the server |
| `Paste the whole link or code from your adjuster.` | Paste the link from the console, all of it |
| `this inspection code is not valid any more` | Codes last 72 hours, and a code from a server with another API key secret does not work. Make a new inspection |
| The console shows `Waiting for the customer` | Tap **Start inspection** in the app and allow the camera |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's code reading (links, pasted text with spaces, wrong codes), the guidance text, the connection note and the requests, and of the server: the passcode, inspections only for adjusters, both tokens (camera and microphone, messages for the adjuster only, 720p, the same room), changed or expired codes refused, and closing the room. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with both type checks and the server's build.

More: [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
