# React Native: watch a live show and go on stage, on Android and iOS

The [live stage](../live-stage/) as a phone app for viewers, with [`@purpleume/react-native`](https://purpleume.com/docs/react-native-sdk/). A viewer watches the host with a token that cannot publish and raises a hand. When the host brings them on stage, the app leaves the room and joins again with a stage token that can publish, so every viewer sees the guest. **Send back** on the host's page returns the guest to the audience. The host goes live from the web page of the `live-stage` example, whose server this app uses unchanged: the stage, the hands and every token stay there, so viewers on phones and in browsers watch the same show.

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a broadcast to 24 viewers during the beta** (25 people, the host's video moderated), or about 33 hours with one guest on stage; after the beta, the free allowance alone covers about 20 hours, or 16 with a guest. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: that many hours of broadcast, half with a guest on stage. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-stage&project-name=live-stage&repository-name=live-stage&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server and the host's page, the `live-stage` folder, with an Upstash Redis database for the stage. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Watching, Raise hand, going on stage and back, and the stage with the host first |
| [`src/stage.ts`](src/stage.ts) | Who is shown on stage and in which order, what an answer of `/api/me` means, and what to do when the room ends |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/join`, `/api/token`, `/api/me`, `/api/hand` and `/api/leave-stage` |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/LiveStage/Info.plist`](ios/LiveStage/Info.plist) | Why the app uses the camera and the microphone |
| [`../live-stage/`](../live-stage/) | The server and the host's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `live-stage` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters for `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open http://localhost:3000/host in a browser, sign in with the passcode and click **Go live with camera**.
4. In another terminal, install the app from the `live-stage-react-native` folder:

   ```sh
   cd purpleume-examples/live-stage-react-native
   npm install
   ```

   Android emulator: forward the emulator's port 3000 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3000 tcp:3000
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches your computer directly.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

5. In the app, type a name and tap **Watch**, then **Raise hand**. On the host's page, click **Bring on stage**: the app's camera comes on and the host sees the guest. **Send back** returns them to the audience. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: a guest there is on stage without a picture.

## How it works

1. **One room.** Everyone joins the room `live-stage`. The server decides the room, the identity and what each token allows; the app sends only a name.
2. **Same viewer, every request.** The server tells viewers apart by a cookie it sets on `/api/join`. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address.
3. **Watching.** A viewer's token has `grants: { publish: false, subscribe: true, sources: [] }`. `Room.connect(token, { getToken })` joins; `getToken` asks `/api/token`, which answers for where the viewer is now. The app shows everyone who publishes, the host first, with `<VideoView>`. Received audio plays by itself.
4. **Raise hand.** The app asks for the camera and microphone permissions, tells `/api/hand`, and from then on asks `/api/me` every 2 seconds. A hand whose app stops asking for 20 seconds disappears from the host's list.
5. **On stage.** A participant's grants cannot be changed while they are connected. So the server marks the viewer as on stage, and the app, on its next question, leaves the room, asks `/api/token` for a token that can publish, joins again with it under a stage identity, and publishes the camera and the microphone.
6. **Sent back.** The server moves the guest back to the audience and removes their stage identity from the room with `participants.remove(..., { ban: true })`. The app sees `disconnected` with `kicked` while on stage, asks for a token again, gets a view-only one and watches again. **Leave the stage** in the app does the same through `/api/leave-stage`.
7. **Moderation.** The tokens of the host and of the guests on stage turn moderation on for their video. A flagged video is covered in its `VideoView` (React Native cannot blur a view, so the cover is opaque), and the tile says it was hidden by moderation. A guest removed by a moderation `disconnect` action goes back to the audience. While your account's moderation is paused, the app says that video is not being checked.

## Before you go live

The obligations of the [`live-stage` example](../live-stage/README.md#before-you-go-live) apply here too: sign-in for the host, who may watch, terms and consent for guests, what happens while moderation is paused, your rule for flagged video, room size, a spending limit and the secrets. For the app:

- **The server address.** Deploy the server (the button above) and set `SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and iOS through `NSAllowsLocalNetworking`.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then. Keep the app and the server on one address: a cookie belongs to the address that set it.
- **Background.** When the app goes to the background the system stops the camera. A guest who leaves the app stays on stage without a picture until the host sends them back; to keep watching with the screen off, add the `audio` background mode on iOS and a foreground service on Android.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| "Waiting for the host to go live." | Click **Go live with camera** on the host's page |
| `Set PURPLEUME_API_SECRET` | Create `live-stage/.env.local` with the secret and restart the server |
| The host does not see the hand | The app must stay open: a hand disappears when the app stops asking for 20 seconds |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie; join sends only a name; the place and the token in each answer; errors) and of the stage's rules (the host first, viewers left out; what an answer of `/api/me` means while the hand is up; back to the audience after being sent back or flagged). `npm run typecheck` checks the app and the tests.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [moderation](https://purpleume.com/docs/moderation/).
