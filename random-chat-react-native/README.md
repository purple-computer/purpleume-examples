# React Native: random video chat on Android and iOS

The [random video chat](../random-chat/) as a phone app. Strangers are paired one to one for a video call, with text chat, a Next button and a Report button. The app talks to the server of the `random-chat` example, unchanged: the matching queue, the tokens, reports and the moderation webhook stay there, so a phone and a browser on that server's page are paired with each other.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-chat&project-name=random-chat&repository-name=random-chat&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `random-chat` folder, with an Upstash Redis database for the queue. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The rules, then searching, the call, Next, Report and the text chat, with `@purpleume/react-native` |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/match`, `/api/token`, `/api/leave` and `/api/report` |
| [`src/words.ts`](src/words.ts) | What the app says when the other person leaves or the call ends |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/RandomChat/Info.plist`](ios/RandomChat/Info.plist) | Why the app uses the camera and the microphone |
| [`../random-chat/`](../random-chat/) | The server: matching, tokens, reports and the moderation webhook |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `random-chat` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `random-chat-react-native` folder:

   ```sh
   cd purpleume-examples/random-chat-react-native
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

4. Accept the rules in the app and tap **Start**. To have someone to talk to, open http://localhost:3000 in a browser on the same computer, accept the rules and press Start. The two are paired. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the stranger sees no picture from you there.

## How it works

1. **Same visitor, every request.** The server tells visitors apart by a cookie it sets on the first `/api/match`. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address, so the app needs nothing of its own for this. The cookie lasts 30 days and survives restarts of the app. The app sends no room and no identity: the server decides both.
2. **Matching.** After **Start**, the app asks for the camera and microphone (Android asks at run time; iOS asks the first time the camera starts), then calls `/api/match` once a second. Once paired, the answer carries a token for a new room of two.
3. **The call.** `Room.connect(token, { getToken, messages: true })` joins the room; `getToken` calls `/api/token` when the SDK has to reconnect. The app publishes the camera and the microphone, shows the stranger's camera full screen with `<VideoView>` and yours in a corner. Received audio plays by itself.
4. **Chat.** Lines go out with `room.sendMessage(text, { topic: 'chat' })` and come in with the `message` event, on the same topic as the browser page.
5. **Next.** The app leaves the room, tells `/api/leave`, and searches again. When the other person leaves, it searches again by itself. Two people who just talked are not paired again for five minutes.
6. **Report.** After a confirmation, the app calls `/api/report`. The server already knows who the visitor is talking to, bans that person from matching for a day and removes them from the room with `participants.remove(..., { ban: true })`.
7. **Moderation.** The server's token turns moderation on for both participants. A flagged video is covered in its `VideoView` (React Native cannot blur a view, so the cover is opaque), and the app says that it was hidden by moderation. While your account's moderation is paused, the app says that video is not being checked.
8. **Background.** When the app goes to the background the system stops the camera, so the app leaves the call and the queue. Back in the app, the user taps Start again.

## Webhooks (optional)

They belong to the server: see [Webhooks in `random-chat`](../random-chat/README.md#webhooks-optional). With them, a `moderation.flagged` event removes and bans the flagged person, phone or browser, without waiting for a report.

## Before you go live

The obligations of the [`random-chat` example](../random-chat/README.md#before-you-go-live) apply here too: terms and age, reports, what happens while moderation is paused, your rule for flagged video, a spending limit and the secret. For the app:

- **The server address.** Deploy the server (the button above) and set `SERVER` in [`App.tsx`](App.tsx) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and `NSAllowsLocalNetworking` on iOS.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then. Keep the app and the server on one address: a cookie belongs to the address that set it.
- **Store review.** App stores look closely at apps where strangers meet on camera. Have the rules, the age check and Report in the app before you submit, and describe in your review notes how moderation and bans work. Moderation checks video only: filter chat text on your server if your service needs it.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET` | Create `random-chat/.env.local` with the secret and restart the server |
| Always "Looking for someone" | Nobody else is searching, or the only other person talked with you in the last five minutes. Open the page in a new private window |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; restart the server to clear it on your computer |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` or "Allow the camera and the microphone" | Allow both for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie; waiting, matched, banned and slowed down) and of the messages the app shows. `npm run typecheck` checks the app and the tests.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/).
