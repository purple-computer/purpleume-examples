# Expo: a video call in a development build

An Expo app that joins a video call with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native), and a token server in `server/` that runs as a Vercel Function. The SDK uses [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so the app runs in a [development build](https://docs.expo.dev/develop/development-builds/introduction/): your own build of the app, with the dev server and fast refresh you know from Expo Go.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=expo%2Fserver&project-name=expo-token-server&repository-name=expo-token-server&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Switches between the home screen and the call |
| [`src/Home.tsx`](src/Home.tsx) | Home screen: your name, the room and the passcode |
| [`src/Call.tsx`](src/Call.tsx) | Joins the room, publishes the camera and microphone, shows everyone's video, mutes and leaves |
| [`src/token.ts`](src/token.ts) | Asks the token server for a token, and again when the SDK reconnects |
| [`app.json`](app.json) | Camera and microphone permissions, written into the native projects by `expo prebuild` |
| [`server/api/token.ts`](server/api/token.ts) | The Vercel Function: `POST /api/token` |
| [`server/lib/token.ts`](server/lib/token.ts) | Checks the passcode and signs the token with `@purpleume/server` |
| [`server/dev.ts`](server/dev.ts) | The same handler on your computer, on port 3001 |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/expo/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/expo
   npm install
   ```

   Android emulator: forward the emulator's port 3001 to your computer, then build.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npx expo run:android
   ```

   iOS Simulator, on a Mac (the simulator reaches your computer directly):

   ```sh
   npx expo run:ios
   ```

   `expo run` generates the `android` and `ios` folders with `expo prebuild`, builds the app, installs it and starts the dev server. Afterwards, `npm start` is enough as long as you change JavaScript only.

4. Enter your name and the passcode, keep the room `expo`, and tap **Join**. To have someone to call, run the app on a second emulator or simulator, or join from a browser with a token of the same project for the room `expo`. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the others see no picture from you there.

To build in the cloud instead, [EAS Build](https://docs.expo.dev/develop/development-builds/create-a-build/) makes the same development build: `npx eas-cli build --profile development`, then install it on a phone. A phone reaches your token server once it is deployed (below).

## How it works

1. **The development build.** `@purpleume/react-native` and `react-native-webrtc` contain native code. `expo prebuild` writes the native projects from `app.json`, with the native modules linked by autolinking; no config plugin is needed for them. The app is a build of its own and loads your JavaScript from the dev server like Expo Go does.
2. **Permissions.** `app.json` sets `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` for iOS, and `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` and `ACCESS_NETWORK_STATE` for Android. `blockedPermissions` removes those of the Expo template that a call does not use. On Android the call screen asks for the camera and microphone at run time; iOS asks the first time the camera starts.
3. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }` in the body. The server checks the passcode, makes an identity, and signs a token for that room and identity with `@purpleume/server`, locally. The API key secret never leaves the server. The app keeps the identity and sends it back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant.
4. **The call.** `src/Call.tsx` joins with `Room.connect(token, { getToken })`, publishes the camera and the microphone, and re-renders after the room's events, with one `<VideoView>` per camera. Received audio plays by itself. The room starts when the first person joins and ends when the last one leaves.
5. **Mute and leave.** **Mute** and **Camera off** call `setMuted`. **Leave**, and the Android back button, close the call screen, which calls `room.disconnect()`. When the app goes to the background the system stops the camera and the SDK starts it again when the app comes back.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the button above, with `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the project's environment variables), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_TOKEN_SERVER=https://your-token-server.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret or the passcode.
- **Release builds** need your signing key on Android and your team on iOS; EAS Build can manage both. Plain `http://` to `127.0.0.1` works in development builds only.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `the token server has no API key` or `no passcode` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Windows limits paths to 260 characters and the native build makes long ones. Clone the repository into a short folder such as `C:\src` and build there |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's token request (the passcode in a header, the identity sent back for a fresh token) and of the token server (the passcode, the room and identity checks, and the token's room, identity and grants). `npm run typecheck` checks both.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
