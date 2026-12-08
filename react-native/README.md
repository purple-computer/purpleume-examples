# React Native: a video call on Android and iOS

A React Native app that joins a video call with [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native), and a small Node.js server that signs its connection tokens.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Joins the room, publishes the camera and microphone, shows everyone's video, mutes and leaves |
| [`server/server.mjs`](server/server.mjs) | Signs connection tokens with `@purpleume/server`, for the emulator and the simulator on your computer only |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/VideoCall/Info.plist`](ios/VideoCall/Info.plist) | Why the app uses the camera and the microphone |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it does not run in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm start
   ```

3. In another terminal, install the app from the `react-native` folder:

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

4. Tap **Join**. To have someone to call, run the [`quickstart`](../quickstart/) in a browser with a key of the same project: both join the room `quickstart`. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: your camera tile stays black and the others see no picture from you.

## How it works

1. The app asks the token server for a token. The server signs it with the API key secret, which never leaves the server.
2. On Android the app asks for the camera and microphone permissions with `PermissionsAndroid`; on iOS the system asks the first time the camera starts.
3. `Room.connect(token)` joins the room named in the token, then the app publishes the camera and the microphone. The room starts when the first person joins and ends when the last one leaves. The room API is the one of the [browser SDK](https://purpleume.com/docs/web-sdk/).
4. The app re-renders after the room's events and reads `room.remoteParticipants`, with one `<VideoView>` per camera. Received audio plays by itself.
5. **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing, and the others see it as muted. The server can mute your track too, for example a host through the REST API: the app then says so, and unmuting fails with `PurpleumeError` `forbidden` until the server lifts its mute (`mutedByServer`). **Leave** calls `room.disconnect()`.
6. When the room ends, the app shows why. A room closed because the account reached its monthly spending limit ends with the reason `spending_limit`.

## Before you use it in your application

The token server gives a token to anyone who asks, so it listens on your computer only and refuses requests that came through a tunnel or a proxy. The Android emulator reaches it through `adb reverse` and the iOS Simulator directly; a phone cannot. Do not publish this server: anyone who could reach `/token` could join your room under any name, on your bill.

To run on real phones, the app needs its own sign-in and a token endpoint on your real server: check who is signed in, and decide the room and the identity on the server. Then set `TOKEN_SERVER` in `App.tsx` to that `https://` address.

Plain `http://` to `127.0.0.1` works here because React Native allows it in debug builds on Android, and `NSAllowsLocalNetworking` allows it on iOS. Your real server uses `https://`.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it. Release builds need your own signing key; see [Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android).

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `unauthorized` | Check that `server/.env` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
