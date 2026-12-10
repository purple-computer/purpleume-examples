# React Native: the student side of an online class on Android and iOS

The [online class](../online-class/) as a phone app for students, with [`@purpleume/react-native`](https://purpleume.com/docs/react-native-sdk/). A student types the class code and a name, watches and hears the teacher, sees the teacher's screen large when it is shared, chats, and raises a hand. When the teacher lets them speak, the app joins again with a token that can publish, and the class sees and hears the student. The teacher runs the class from the web page of the `online-class` example, whose server this app uses unchanged: the class codes, the tokens, who may speak and the hands stay there, so students on phones and in browsers are in the same class.

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=online-class&project-name=online-class&repository-name=online-class&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%208%20or%20more%20characters%20that%20the%20teacher%20types%20to%20start%20a%20class&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server and the teacher's page, the `online-class` folder, with an Upstash Redis database for the classes. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Joining with the code and a name, the teacher and their screen, the students who speak, Raise hand, Mute, Leave and the chat |
| [`src/lesson.ts`](src/lesson.ts) | The class code, the message topics shared with the teacher's page, what a message from the server means, and what the app says |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/join`, `/api/token`, `/api/me` and `/api/leave` |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/OnlineClass/Info.plist`](ios/OnlineClass/Info.plist) | Why the app uses the camera and the microphone |
| [`../online-class/`](../online-class/) | The server and the teacher's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `online-class` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode for `TEACHER_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. Open http://localhost:3000 in a browser, type the passcode under **Teach a class** and press **Start a class**. The page shows the class code.
4. In another terminal, install the app from the `online-class-react-native` folder:

   ```sh
   cd purpleume-examples/online-class-react-native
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

5. In the app, type the class code and a name and tap **Join the class**. Tap **Raise hand**; on the teacher's page, press **Allow to speak**. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the class sees no picture from a student there.

## How it works

1. **Joining.** The app sends only the code and a name to `/api/join`. The server looks up the room, makes a random identity for the student and keeps both behind a cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address. When the app starts again, `/api/me` says whether the student is still in a class, and the app goes back into it.
2. **Watching.** `Room.connect(token, { getToken, messages: true })` joins with a token from `/api/token`; `getToken` asks the same route when the SDK has to reconnect. A student's token has `publish: false`: they receive the teacher's video and audio and can chat, but purpleUMe refuses anything they try to publish.
3. **The teacher's screen.** The teacher shares their screen from the browser as a second video track. The app shows it large with `objectFit="contain"`, and the teacher's camera in a small tile. Received audio plays by itself.
4. **Raising a hand.** The app sends a message with the topic `hand` to the teacher only: `room.sendMessage(JSON.stringify({ raised }), { topic: 'hand', to: 'teacher' })`.
5. **Allowed to speak.** A token's grants are fixed for the connection it opens. When the teacher presses **Allow to speak**, the server records it and sends the student a message with the topic `speak` from the REST API. The app acts only on such messages without a sender, so another student cannot fake one: it leaves, joins again with a new token that allows the camera and the microphone, asks for the permissions on Android, and publishes both. **Stop speaking** mutes the student through the REST API at once and sends the same message, and the app joins again without the right to publish. Until then, a mute set by the server cannot be lifted by the app (`setMuted` rejects with `forbidden`), and the button says so.
6. **Missed messages.** Messages that arrive while the message connection reconnects are lost. When it is open again, the app asks `/api/me` whether the teacher changed anything meanwhile.
7. **Chat.** Lines go out with `room.sendMessage(text, { topic: 'chat' })` and come in with the `message` event, on the same topic as the browser pages. They are shown as text.
8. **Moderation.** The server's tokens turn moderation on. A flagged video is covered in its `VideoView` (React Native cannot blur a view, so the cover is opaque), and the tile says it was hidden by moderation. While your account's moderation is paused, the app says that video is not being checked.
9. **The end.** **End class** on the teacher's page closes the room; the app gets `disconnected` with `room_closed` and goes back to the first screen. **Leave** calls `/api/leave`.

## Before you go live

The obligations of the [`online-class` example](../online-class/README.md#before-you-go-live) apply here too: sign-in, what happens while moderation is paused, children, recordings, room size, a spending limit and the secrets. For the app:

- **The server address.** Deploy the server (the button above) and set `SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and iOS through `NSAllowsLocalNetworking`.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then. Keep the app and the server on one address: a cookie belongs to the address that set it.
- **Background.** When the app goes to the background the system stops the camera. To keep hearing the class with the screen off, add the `audio` background mode on iOS and a foreground service on Android.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `no class with this code` | Check the code on the teacher's page. A class kept in memory is gone when the server restarts |
| `Set PURPLEUME_API_SECRET` | Create `online-class/.env.local` with the secret and restart the server |
| "Waiting for the teacher..." | The teacher's page has not joined yet, or was closed. Open it again |
| Raise hand does nothing on the teacher's page | The teacher's page must be open; hands are messages to the teacher and are not stored |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie; join sends only the code and the name; errors) and of the class's rules on the student's side (class codes, the hand message, only a message from the server lets a student speak, chat authors and the end of the class). `npm run typecheck` checks the app and the tests.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/).
