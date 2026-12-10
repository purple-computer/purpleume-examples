# React Native: the patient's app for video visits on Android and iOS

The [telehealth visit](../telehealth/) as a patient app, with [`@purpleume/react-native`](https://purpleume.com/docs/react-native-sdk/) and React Navigation. The patient pastes the visit link the clinic sent, types a name and taps **I am ready**. The app waits in the waiting screen until the clinician admits them, then joins a two-person video call with a chat; while the connection drops, it shows **Reconnecting...** until the SDK is back. The clinician works from the web page of the `telehealth` example, whose server this app uses unchanged: it mints the patient's token only after the clinician has admitted that patient, so nobody can enter a visit early.

The same use case in other stacks: [Next.js](../telehealth), [Flutter](../telehealth-flutter), [Jetpack Compose](../telehealth-jetpack-compose).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting costs nothing: the patient joins the room only once admitted. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth&project-name=telehealth&repository-name=telehealth&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20clinicians&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server and the clinic's page, the `telehealth` folder, with an Upstash Redis database for the visits. The app is built on your computer. The `telehealth` folder also has a [`render.yaml`](../telehealth/render.yaml) for Render.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The three screens in a native stack: check-in, the waiting screen, and the visit with the chat |
| [`src/visit.ts`](src/visit.ts) | The visit id from the link, the waiting screen's timing, the chat's retries and what the app says when a visit ends |
| [`src/api.ts`](src/api.ts) | Calls the server's check-in, status and token routes, each with a ten-second limit |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`android/app/src/main/java/com/telehealth/MainActivity.kt`](android/app/src/main/java/com/telehealth/MainActivity.kt) | Starts from the first screen after Android ended the app, as React Navigation's screens need |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/Telehealth/Info.plist`](ios/Telehealth/Info.plist) | Why the app uses the camera and the microphone |
| [`../telehealth/`](../telehealth/) | The server and the clinic's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture), React Navigation 7 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `telehealth` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CLINICIAN_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open http://localhost:3000/clinic in a browser, type the passcode and press **Sign in**, then **New visit**. Copy the patient's link from the list.
4. In another terminal, install the app from the `telehealth-react-native` folder:

   ```sh
   cd purpleume-examples/telehealth-react-native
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

5. In the app, paste the link, type a name and tap **I am ready**. In the clinic, the patient shows as waiting: press **Admit**, then **Join**. Both are in the visit. Press **End visit** to close it. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the clinician sees no picture from the patient there.

## How it works

1. **Check-in.** The app reads the visit id from the pasted link and sends only the name to `POST /api/visits/<id>/check-in`. The server makes the patient's identity and keeps it, with the visit and the name, in a signed, HTTP-only cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address. The first patient to check in owns the visit. The app asks for the camera and microphone permissions here, in the waiting screen's time.
2. **The waiting screen.** The app asks `GET /api/visits/<id>/status` every three seconds, for an hour at most; then it stops and offers **Keep waiting**. Each request gives up after ten seconds.
3. **The token only after Admit.** `POST /api/visits/<id>/token` answers only when the cookie's patient owns the visit and the clinician has admitted them; before that `403`, after **End visit** `410`. The token names the room from the visit and the identity from the cookie, and allows the camera, the microphone and messages.
4. **The visit.** On `admitted`, the waiting screen replaces itself with the visit screen, which joins with `Room.connect(token, { getToken, messages: true })`. `getToken` asks the same route, so a reconnect goes through the same check. The app publishes the camera and the microphone, shows the clinician with `<VideoView>` and the patient in a corner. While the connection drops, `room.state` is `reconnecting` and the app shows a notice until it is back.
5. **The chat.** `room.sendMessage(text, { topic: 'chat' })` sends a line; the `message` event brings the clinician's, on the same topic as the clinic's page. Right after joining, the message channel can still be opening, so a send that fails with `not_connected` is tried again a few times.
6. **End visit.** The clinic marks the visit ended, so nobody gets a new token, and closes the room. The app gets `disconnected` with `room_closed` and goes back to the first screen, which says the visit has ended.
7. **Screens.** React Navigation's native stack holds the three screens. The visit screen has no back button or back gesture; **Leave** leaves on purpose. On Android, [`MainActivity.kt`](android/app/src/main/java/com/telehealth/MainActivity.kt) passes no saved state to `onCreate`, so after Android ended the app in the background it starts again from check-in instead of a screen it cannot restore.

## Before you go live

The obligations of the [`telehealth` example](../telehealth/README.md#before-you-go-live) apply here too: sign-in, appointments, records, moderation, room size, a spending limit and the secrets. For the app:

- **The server address.** Deploy the server (the button above) and set `SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and iOS through `NSAllowsLocalNetworking`.
- **Opening the link in the app.** Here the patient pastes the link. To open the app from the link itself, set up [Android App Links](https://developer.android.com/training/app-links) and [iOS Universal Links](https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app) for your domain, and add a [linking configuration](https://reactnavigation.org/docs/deep-linking) for the check-in screen.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then. Keep the app and the server on one address: a cookie belongs to the address that set it.
- **Background.** When the app goes to the background the system stops the camera. To keep the visit's sound with the screen off, add the `audio` background mode on iOS and a foreground service on Android.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| "There is no visit with this link" | Copy the link again from the clinic. Visits kept in memory are gone when the server restarts |
| "Someone else has checked in for this visit" | The link was used on another device or browser first. Create a new visit |
| The waiting screen never ends | Press **Admit** in the clinic. The clinic's page must be on the same server |
| `Set PURPLEUME_API_SECRET` | Create `telehealth/.env.local` with the secret and restart the server |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie and a time limit; check-in sends only the name; no token before Admit and none after the end) and of the visit's rules (the visit id from the link, the hour-long waiting screen, the chat's retries while the message channel opens, and what the app says at the end). `npm run typecheck` checks the app and the tests.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [reconnection](https://purpleume.com/docs/reconnection/).
