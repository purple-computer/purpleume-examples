# Expo: online clinic visits, the patient's app

The patients' side of the [online clinic visits](../telehealth/) as an Expo app. The patient opens the visit link the clinic sent (or pastes it), sees the round trip to purpleUMe, allows the camera and the microphone, types a name and waits in the waiting room. When the clinician presses **Admit**, the app joins the visit: the clinician large, the patient small, mute, camera off and a chat for spelling things out. **End visit** on the clinic page closes the room and the app says that the visit has ended. The clinicians stay on the server's web page. The screens are [Expo Router](https://docs.expo.dev/router/introduction/) files, and the call runs on [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) in a [development build](https://docs.expo.dev/develop/development-builds/introduction/). The app talks to the server of the `telehealth` example, unchanged, so the same visit link works in the app and in a browser.

The same use case in other stacks: [Next.js](../telehealth), [Express](../telehealth-express), [Angular](../telehealth-angular), [Django](../telehealth-django), [Laravel](../telehealth-laravel).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting costs nothing: the patient joins the room only once admitted. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth&project-name=telehealth&repository-name=telehealth&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20clinicians&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `telehealth` folder, with an Upstash Redis database for the visits. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`app/_layout.tsx`](app/_layout.tsx) | The Expo Router stack around the pages |
| [`app/index.tsx`](app/index.tsx) | The visit link, pasted; the app's link `telehealth://visit/<id>` skips this page |
| [`app/visit/[id].tsx`](app/visit/[id].tsx) | Before the visit (the round trip with `measureRtt`, the permissions, the name), the waiting room, then the visit |
| [`components/VisitCall.tsx`](components/VisitCall.tsx) | The visit: joins with `Room.connect`, the two videos, mute, camera off, leave, the chat and the reconnecting notice |
| [`src/api.ts`](src/api.ts) | Calls the server's check-in, status and token routes, with a time limit; the visit id in a link |
| [`src/waiting.ts`](src/waiting.ts) | What each status answer means for the waiting room, why the visit ended, the round trip in words |
| [`src/config.ts`](src/config.ts) | The server's address, from `EXPO_PUBLIC_SERVER_URL` |
| [`app.json`](app.json) | Camera and microphone permissions, and the `telehealth` scheme for visit links |
| [`../telehealth/`](../telehealth/) | The server, and the clinic's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so it runs in a development build, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `telehealth` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `CLINICIAN_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `telehealth-expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/telehealth-expo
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

4. As the clinician, open http://localhost:3000/clinic in a browser, type the passcode, press **Sign in**, then **New visit**. Copy the patient's link.
5. In the app, paste the link and tap **Open the visit**. The page shows the round trip; type a name and tap **I am ready**.
6. In the clinic, the patient shows as waiting. Press **Admit**, then **Join**: the app and the browser are in the visit. Send a chat message from either side, then press **End visit**. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the clinician sees no picture from you there.

## How it works

1. **The visit link.** The clinic gives the patient `/visit/<id>`. The app reads the id from the pasted link (or from `telehealth://visit/<id>`, which opens `app/visit/[id].tsx` directly). The room name stays on the server.
2. **Before the visit.** `listRegions()` and `measureRtt()` measure the round trip to purpleUMe without a token, and the app asks for the camera and the microphone before the waiting room, so that the visit does not start with a system prompt.
3. **Check-in.** `POST /api/visits/<id>/check-in` with the name. The server makes the patient's identity and keeps it in a signed cookie; React Native keeps cookies like a browser does and sends them back with every `fetch` to the same address. The first patient to check in owns the visit.
4. **The waiting room.** The app asks `GET /api/visits/<id>/status` every three seconds, for up to an hour, and says so when the clinic cannot be reached. Waiting costs nothing: nobody is in the room yet.
5. **Admitted.** Only now does `POST /api/visits/<id>/token` answer with a token; before, it answers 403. The app joins with `Room.connect(token, { getToken, messages: true })` and publishes the camera and the microphone. `getToken` goes to the same route on every reconnect, so after **End visit** there is no new token.
6. **The chat** is sent with `room.sendMessage(text, { topic: 'chat' })` and received through the `message` event, on the same topic as the clinic's web page. Right after joining, the message channel can still be opening, so the app tries again on `not_connected`.
7. **End visit** closes the room with the REST API. The app hears `disconnected` with the reason `room_closed` and says that the visit has ended.

## Before you go live

The obligations of the [`telehealth` example](../telehealth/README.md#before-you-go-live) apply here too. For the app:

- **The server address.** Deploy the server (the button above), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_SERVER_URL=https://your-telehealth.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret or the passcode.
- **Visit links that open the app.** `telehealth://` links open the app only where it is installed. To open the `https://` visit links in the app, set up [Android App Links and iOS universal links](https://docs.expo.dev/linking/overview/) for your server's domain.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only. Keep the app on one address.
- **Release builds** need your signing key on Android and your team on iOS; [EAS Build](https://docs.expo.dev/build/introduction/) can manage both. Plain `http://` to `127.0.0.1` works in development builds only.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `This is not a visit link.` | Paste the whole link from the clinic page, or the 24-character id at its end |
| The visit is not found | Create a new visit; visits in memory are lost when the server restarts |
| Waiting and never admitted | Press **Admit** on the clinic page; the clinic page must stay signed in |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Clone the repository into a short folder such as `C:\src` and build there |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (check-in with the name; status and token with the cookie and a time limit; no token before **Admit**), of the visit id read from a link, of what each answer means for the waiting room, and of the texts for the end of the visit and the round trip. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [network test](https://purpleume.com/network-test/).
