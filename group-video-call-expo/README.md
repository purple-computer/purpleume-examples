# Expo: group video meetings

The [group video meeting](../group-video-call/) as an Expo app. Someone creates a meeting with the host passcode and sends the link around; everyone who opens it, in the app or in a browser, enters a name and joins the same grid. The grid changes its columns as people come and go, has pages past nine people, and a tap on a tile puts that person large with the others in a strip below. The screens are [Expo Router](https://docs.expo.dev/router/introduction/) files, and the call runs on [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) in a [development build](https://docs.expo.dev/develop/development-builds/introduction/). The app talks to the server of the `group-video-call` example, unchanged, so phones and browsers meet in the same room. It needs no database.

The same use case in other stacks: [Next.js](../group-video-call), [Flutter](../group-video-call-flutter), [Jetpack Compose](../group-video-call-jetpack-compose), [Express](../group-video-call-express).

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call&project-name=group-video-call&repository-name=group-video-call&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meeting%20links&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server, the `group-video-call` folder, and asks for the API key secret and the host passcode. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`app/_layout.tsx`](app/_layout.tsx) | The Expo Router stack around the pages |
| [`app/index.tsx`](app/index.tsx) | Home: open a meeting from its link or id, or create one with the host passcode |
| [`app/m/[id].tsx`](app/m/[id].tsx) | A meeting at `/m/<id>`, the same path as the server's web page: your name, then the meeting |
| [`components/Meeting.tsx`](components/Meeting.tsx) | Joins the room, publishes the camera and microphone, the grid, pages, the large tile, mute and invite |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/meetings`, `/join` and `/token`; reads a meeting id from a pasted link |
| [`src/layout.ts`](src/layout.ts) | The grid's columns and pages |
| [`src/config.ts`](src/config.ts) | The server's address, from `EXPO_PUBLIC_SERVER_URL` |
| [`app.json`](app.json) | Camera and microphone permissions, and the `groupvideocall` scheme for links into the app |
| [`../group-video-call/`](../group-video-call/) | The server: meeting ids, names and tokens, and the same meeting in a browser |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so it runs in a development build, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `group-video-call` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `group-video-call-expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/group-video-call-expo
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

4. In the app, type the host passcode and tap **New meeting**, enter a name and tap **Join**. **Invite** shares the meeting's link: open it in a browser on the same computer (http://localhost:3000/m/...), enter a name, and you are both in the grid. A meeting created on the web page opens in the app too: paste its link on the home screen. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the others see no picture from you there.

## How it works

1. **Pages and links.** Expo Router turns the files in `app/` into a stack. A meeting lives at `/m/<id>`, the same path as on the server's web page, so `groupvideocall://m/<id>` opens it in the app (the `scheme` in `app.json`), and a pasted web link or id goes to the same page.
2. **Meeting ids without a database.** `POST /api/meetings` with the host passcode makes an id: ten random characters and a MAC of them, made with a key derived from your API key secret. Only the server can make an id that its token route accepts.
3. **Who joins.** `POST /api/meetings/<id>/join` with a name makes a random identity and keeps it, with the meeting and the name, in a signed cookie. React Native keeps cookies like a browser does and sends them back with every `fetch` to the same address, so the app never picks a room or an identity.
4. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and the cookie, then signs a token for the meeting's room. `Room.connect(token, { getToken })` joins; `getToken` asks the same route again when the SDK reconnects. The app asks for the camera and microphone on Android, then publishes both.
5. **The grid.** You first, then everyone else. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages; a tap puts one person large with the others in a strip. Each tile says when the microphone is muted and when the connection is weak (`connectionQuality`). Received audio plays by itself.
6. **Leaving.** **Leave**, the Android back button and leaving the page call `room.disconnect()`. The room ends when the last person leaves.

Screen sharing stays on the web page: the React Native SDK publishes the camera and the microphone. Shares from browsers show in the app's grid as tiles of their own.

## Before you go live

- **Sign-in.** The host passcode stands in for your sign-in, and anyone with a link can join under any name. Have signed-in users create meetings, and decide on the server who may join which meeting.
- **The server address.** Deploy the server (the button above), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_SERVER_URL=https://your-group-video-call.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret or the passcode.
- **Links that open the app.** `groupvideocall://` links open the app only where it is installed. To open `https://` meeting links in the app, set up [Android App Links and iOS universal links](https://docs.expo.dev/linking/overview/) for your server's domain.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only. Keep the app on one address.
- **Spending limit.** Set one in the dashboard.
- **Release builds** need your signing key on Android and your team on iOS; [EAS Build](https://docs.expo.dev/build/introduction/) can manage both. Plain `http://` to `127.0.0.1` works in development builds only.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Set HOST_PASSCODE to at least 12 characters` or `Set PURPLEUME_API_SECRET` | Fill in `group-video-call/.env.local` and restart the server |
| `wrong passcode` | Type the `HOST_PASSCODE` of the server |
| `no such meeting` | The id was not made by this server, or by a server with another API key secret |
| `The meeting is full for this plan.` | The room reached your plan's limit of participants |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Clone the repository into a short folder such as `C:\src` and build there |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (the passcode, the name and the token route, all with the cookie), of reading a meeting id from a pasted link, and of the grid's columns and pages. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
