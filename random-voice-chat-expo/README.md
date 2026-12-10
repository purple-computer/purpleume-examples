# Expo: anonymous random voice chat

The [random voice chat](../random-voice-chat/) as an Expo app. Tap **Talk**, be paired with a stranger and hear each other's voice: no faces, no names, only a random nickname and colour for each call. **Next** moves on to someone new and **Report** removes the stranger and keeps them out of matching for a day. The screens are [Expo Router](https://docs.expo.dev/router/introduction/) files, and the call runs on [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) in a [development build](https://docs.expo.dev/develop/development-builds/introduction/). The app talks to the server of the `random-voice-chat` example, unchanged: the queue, the voice-only tokens and reports stay there, so a phone and a browser on that server's page are paired with each other.

The same use case in other stacks: [Next.js](../random-voice-chat), [Flutter](../random-voice-chat-flutter), [Jetpack Compose](../random-voice-chat-jetpack-compose).

**On the Pro plan, the free allowance and the beta credit cover about 3,300 hours of these calls a month during the beta** (two people, audio rooms are priced as audio), and the free allowance alone about 1,600 hours after it. Audio is not moderated, so nothing is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-voice-chat&project-name=random-voice-chat&repository-name=random-voice-chat&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `random-voice-chat` folder, with an Upstash Redis database for the queue and the bans. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`app/_layout.tsx`](app/_layout.tsx) | The Expo Router stack around the two pages |
| [`app/index.tsx`](app/index.tsx) | The rules and the 18-or-older confirmation |
| [`app/talk.tsx`](app/talk.tsx) | Searching, the voice call, Mute, Next, Report and Stop, with `@purpleume/react-native` |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/match`, `/api/token`, `/api/leave` and `/api/report`; reads the stranger's colour |
| [`src/words.ts`](src/words.ts) | What the app does and says when the stranger leaves or the call ends |
| [`src/config.ts`](src/config.ts) | The server's address, from `EXPO_PUBLIC_SERVER_URL` |
| [`app.json`](app.json) | The microphone permission, the camera blocked, and background audio on iOS |
| [`../random-voice-chat/`](../random-voice-chat/) | The server: matching, voice-only tokens and reports |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so it runs in a development build, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `random-voice-chat` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-voice-chat
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `random-voice-chat-expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/random-voice-chat-expo
   npm install
   ```

   Android emulator: forward the emulator's port 3000 to your computer, then build.

   ```sh
   adb reverse tcp:3000 tcp:3000
   npx expo run:android
   ```

   iOS Simulator, on a Mac (the simulator reaches your computer directly):

   ```sh
   npx expo run:ios
   ```

   `expo run` generates the `android` and `ios` folders with `expo prebuild`, builds the app, installs it and starts the dev server. Afterwards, `npm start` is enough as long as you change JavaScript only.

4. Accept the rules in the app and tap **Talk**. To have someone to talk to, open http://localhost:3000 in a browser on the same computer, accept the rules and press Talk. The two are paired, each under a nickname. Use headphones or mute the speakers.

## How it works

1. **An audio room.** The server's tokens set `maxResolution: 'audio'` and allow the microphone only. The app publishes the microphone and nothing else; purpleUMe would refuse a camera in this room, and the minutes are priced as audio. `app.json` asks for the microphone and blocks the camera permission that `react-native-webrtc` brings along, so the app never asks for it.
2. **Same device, every request.** The server tells devices apart by a random id in a cookie it sets on the first `/api/match`. React Native keeps cookies like a browser does and sends them back with every `fetch` to the same address. The identity in the room is made from that id on the server, and the nickname from the identity and the room, so the same person has a new nickname in every call.
3. **Matching.** After **Talk**, the app asks for the microphone (Android asks at run time; iOS asks the first time it starts, with the text from `app.json`), then calls `/api/match` once a second. The answer with a match carries the token and your nickname and colour; the stranger's colour comes from the `metadata` of their token.
4. **The call.** `Room.connect(token, { getToken })` joins the room; `getToken` calls `/api/token` when the SDK has to reconnect. Received audio plays by itself: there is nothing to attach. **Mute** calls `setMuted('microphone', ...)`, and the other side shows **(muted)** next to the nickname, so silence is not mistaken for a dropped call.
5. **Next and leaving.** **Next** leaves the room, tells `/api/leave` and searches again. When the stranger leaves, the app searches again by itself. When their network drops (`timeout`), it waits 20 seconds for them to come back.
6. **Report.** After a confirmation, the app calls `/api/report`. The server already knows who the stranger is, bans their device from matching for a day and removes them with `participants.remove(room, identity, { ban: true })`.
7. **Background.** On iOS the call goes on with the screen off: `UIBackgroundModes` `audio` in `app.json` keeps the audio session. Android takes the microphone away from apps in the background unless they run a foreground service, so the app leaves the call there and says so.

## Before you go live

The obligations of the [`random-voice-chat` example](../random-voice-chat/README.md#before-you-go-live) apply here too: terms and age, reports, a spending limit and the secret. For the app:

- **The server address.** Deploy the server (the button above), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_SERVER_URL=https://your-random-voice-chat.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only. Keep the app on one address.
- **Calls with the screen off on Android.** To keep talking in the background there, run a foreground service of the type `microphone` with a notification, from a config plugin or a library that adds one.
- **Store review.** App stores look closely at apps where strangers talk. Have the rules, the age check and Report in the app before you submit, and describe how reports and bans work in your review notes.
- **Release builds** need your signing key on Android and your team on iOS; [EAS Build](https://docs.expo.dev/build/introduction/) can manage both. Plain `http://` to `127.0.0.1` works in development builds only.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET` | Create `random-voice-chat/.env.local` with the secret and restart the server |
| Always "Looking for someone" | Nobody else is searching, or the only other person talked with you in the last five minutes. Open the page in a new private window |
| `You cannot be matched right now` | You were reported. The ban lasts a day; restart the server to clear it on your computer |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Clone the repository into a short folder such as `C:\src` and build there |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` or "Allow the microphone" | Allow the microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie; waiting, matched with a nickname, banned and slowed down), of the colour read from the token's metadata, and of what the app does when the stranger leaves or the call ends. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [concepts](https://purpleume.com/docs/concepts/).
