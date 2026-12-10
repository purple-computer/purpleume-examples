# Expo: audio rooms, the listener's app

The listeners' side of the [audio rooms](../audio-rooms-nextjs/) as an Expo app. A listener pastes the talk link the host shared (or opens the app's link), types a name and taps **Listen**: the app joins the talk and plays the stage. **Raise hand** tells the host; when the host's invitation arrives, **Join the stage** reconnects as a speaker with the microphone, and **Leave the stage** goes back to the audience. A mute from the host shows on the app and holds. The host runs the talk from the server's web page. The screens are [Expo Router](https://docs.expo.dev/router/introduction/) files, and the audio runs on [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) in a [development build](https://docs.expo.dev/develop/development-builds/introduction/). The app talks to the server of the `audio-rooms-nextjs` example, unchanged, so listeners in the app and in a browser are in one audience.

The same use case in other stacks: [Next.js](../audio-rooms-nextjs), [Nuxt](../audio-rooms-nuxt), [SvelteKit](../audio-rooms-sveltekit), [Flutter](../audio-rooms-flutter), [Jetpack Compose](../audio-rooms-jetpack-compose), [SwiftUI](../audio-rooms-swiftui).

**On the Pro plan, the free allowance and the beta credit cover about 330 hours of a talk with 20 people a month during the beta** (audio-only rooms), and the free allowance alone about 165 hours after it. Every listener counts as a participant. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-nextjs&project-name=audio-rooms-nextjs&repository-name=audio-rooms-nextjs&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Faudio-rooms-nextjs%23run-it)

The button deploys the server, the `audio-rooms-nextjs` folder; it needs no database. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`app/_layout.tsx`](app/_layout.tsx) | The Expo Router stack around the pages |
| [`app/index.tsx`](app/index.tsx) | The talk link, pasted; the app's link `audiorooms://talk/<id>` skips this page |
| [`app/talk/[id].tsx`](app/talk/[id].tsx) | The talk page: the listener's name and **Listen**, then the talk, then why it ended |
| [`components/TalkRoom.tsx`](components/TalkRoom.tsx) | The talk: joins as a listener or a speaker, the stage and the audience, raise hand, the invitation, mute, leave |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/listener` and `/api/talks/<id>/token`, with the cookie |
| [`src/stage.ts`](src/stage.ts) | Roles and the topic from metadata, the stage and the audience, the server's stage messages, the talk id in a link |
| [`src/config.ts`](src/config.ts) | The server's address, from `EXPO_PUBLIC_SERVER_URL` |
| [`app.json`](app.json) | The microphone permission, background audio on iOS, and the `audiorooms` scheme |
| [`../audio-rooms-nextjs/`](../audio-rooms-nextjs/) | The server, and the host's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so it runs in a development build, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `audio-rooms-nextjs` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-nextjs
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `audio-rooms-expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/audio-rooms-expo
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

4. As the host, open http://localhost:3000 in a browser, sign in with the passcode, type a topic, press **Start a talk**, then **Open the talk**. Copy the talk's address.
5. In the app, paste the address and tap **Open the talk**, then type a name and tap **Listen**. The app shows the topic and the host on the stage, and you hear the host.
6. Tap **Raise hand**. On the host's page, press **Invite to stage**; in the app, tap **Join the stage**. Now the host hears you. Use headphones or mute the speakers.

## How it works

1. **The name.** `POST /api/listener` keeps the name with a new identity in a signed cookie; React Native keeps cookies like a browser does and sends them back with every `fetch` to the same address.
2. **Listening.** `POST /api/talks/<id>/token` gives a listener token: subscribe and messages, no publishing, billed at the audio rate. The app joins with `Room.connect(token, { getToken, messages: true })`. Voices play by themselves: there is nothing to attach. The role and the host's topic are in the participants' metadata, so the app splits the stage from the audience by it.
3. **Raise hand.** `room.sendMessage('up', { topic: 'hand', to: ['host'] })` goes to the host only. Right after joining, the message channel can still be opening, so the app tries again on `not_connected`.
4. **The invitation.** The host's page sends the server message `{ "type": "invite", "invite": "<signed>" }` on the topic `stage` to this listener. The app accepts it only from the server (a message with no sender). **Join the stage** connects again with a token asked for with the invitation; the server checks it and gives a speaker token, and the app publishes the microphone.
5. **Back to the audience.** When the host moves the speaker back, the server mutes the microphone and sends `{ "type": "audience" }`; the app connects again as a listener. **Leave the stage** does the same from the app.
6. **Mute and remove.** A mute from the host shows as `mutedByServer` and the app disables its own **Unmute**. A listener removed by the host sees why the talk ended.
7. **In the background.** On iOS, listening and speaking go on (`UIBackgroundModes: audio`). On Android, the system takes the microphone away from an app in the background unless it runs a foreground service, so a speaker goes back to the audience there; listening goes on.

## Before you go live

The obligations of the [`audio-rooms-nextjs` example](../audio-rooms-nextjs/README.md#before-you-go-live) apply here too. For the app:

- **The server address.** Deploy the server (the button above), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_SERVER_URL=https://your-audio-rooms.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret or the passcode.
- **Speaking from the background on Android** needs a foreground service of the type `microphone` with a notification. Add it with a config plugin if your speakers should keep talking with the screen off.
- **Talk links that open the app.** `audiorooms://` links open the app only where it is installed. To open the `https://` talk links in the app, set up [Android App Links and iOS universal links](https://docs.expo.dev/linking/overview/) for your server's domain.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only. Keep the app on one address.
- **Release builds** need your signing key on Android and your team on iOS; [EAS Build](https://docs.expo.dev/build/introduction/) can manage both. Plain `http://` to `127.0.0.1` works in development builds only.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Paste the link of a talk.` | Paste the whole address of the talk from the host's page |
| `enter a name first` | The server restarted or the cookie expired; go back and tap **Listen** again |
| `Waiting for the host...` and silence | The host's page must stay in the talk; open it again with **Open the talk** |
| The host sees no raised hand | Lower the hand and raise it again; a message sent before the host's page joined is not stored |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Clone the repository into a short folder such as `C:\src` and build there |
| `device_permission_denied` | Allow the microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (the name, then tokens with or without an invitation, all with the cookie; the role only from the server; refusals), of roles and the topic from metadata, of the stage and the audience, of the server's stage messages, of sending again while the messages are still opening, of the talk id read from a link, and of why the talk ended. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/).
