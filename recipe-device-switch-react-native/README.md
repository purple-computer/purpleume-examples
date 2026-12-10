# Flip the camera and change the audio output in React Native

A React Native call screen with two controls: **Back camera / Front camera** moves your published camera to the other lens, and **Audio** lists where the call plays (earpiece, speaker, wired headset, Bluetooth) and lets you choose. The camera switch changes the constraints of the track [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) publishes; the audio output goes through [`react-native-incall-manager`](https://www.npmjs.com/package/react-native-incall-manager). A token server in `server/` signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-device-switch-react-native%2Fserver&project-name=recipe-device-switch-react-native&repository-name=recipe-device-switch-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The join form and the call: `flip()` switches the camera, `choose()` and `toggleSpeaker()` pick the audio output |
| [`src/devices.ts`](src/devices.ts) | The other lens and the button's label; `parseRoutes()`, the list of outputs and the one in use, from InCallManager's event |
| [`src/tokenClient.ts`](src/tokenClient.ts) | Asks the token server for a token, and again when the SDK reconnects |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs the token with `@purpleume/server` |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-device-switch-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-device-switch-react-native` folder and start it:

   ```sh
   npm install
   npm run android
   ```

   For iOS, install the pods once, then start the app:

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; [`src/config.ts`](src/config.ts) picks the right one.

4. Enter the passcode, keep the room `devices-demo` and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers.

The emulator has a front and a back camera with two virtual scenes, so the switch shows. It has few audio outputs, so the **Audio** list is short there; try it on a phone with a headset.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-device-switch-react-native/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room with a new identity, allowing the camera and the microphone. The answer also carries a seat: the app sends it back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant.
2. **The camera.** The app publishes with `publishCamera({ facingMode: 'user' })`. **Back camera** calls `applyConstraints({ facingMode: 'environment' })` on the publication's `track.mediaStreamTrack`, the react-native-webrtc track, which moves the capture to the other lens. The publication and its track stay the same, so the others keep the same tile and see the new picture after a moment. `getSettings().facingMode` says which lens the device gave; on a device with one camera it stays where it was, and the app says so. Your own view is mirrored for the front camera only (`mirror` of `<VideoView>`).
3. **The audio session.** `InCallManager.start({ media: 'video' })` when the call starts puts Android in communication mode with the speaker for a video call, and `InCallManager.stop()` when it ends gives the audio back. InCallManager holds a wake lock during the call, so `AndroidManifest.xml` lists `android.permission.WAKE_LOCK`; without it the app closes the moment the call starts.
4. **The outputs on Android.** InCallManager sends `onAudioDeviceChanged` whenever a headset connects or disconnects, with the outputs as a JSON string and the one in use. `parseRoutes()` turns that into the list the **Audio** button opens, and `chooseAudioRoute('BLUETOOTH')` (or `EARPIECE`, `SPEAKER_PHONE`, `WIRED_HEADSET`) moves the call there. The microphone follows: while a headset plays the call, its microphone is used.
5. **The output on iOS.** iOS routes to a connected headset by itself; the button turns the speaker on or off with `setForceSpeakerphoneOn`.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Put the address there, never the API key secret or the passcode. Plain `http://` to your computer works because Android allows it in debug builds and `NSAllowsLocalNetworking` allows it on iOS; remove `NSAllowsLocalNetworking` before you ship.
- **Bluetooth on Android 12 and later.** Choosing a Bluetooth headset can need the `BLUETOOTH_CONNECT` permission. Add it to the manifest and ask for it if you show the list to people with headsets.
- **After the background.** When the app returns from the background, the SDK starts the camera again with the options it was published with (`facingMode: 'user'`). If the person had flipped to the back camera, flip again on `AppState` `active`, or publish with the facing they chose last.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` in `src/config.ts` to the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `This device has one camera.` | Expected on many tablets; the button stays for devices with two |
| **Audio** is greyed out | Only one output is connected. Plug in or pair a headset |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` when building on Windows | Clone into a short folder such as `C:\src`, or map this folder to a drive letter with `subst` and build from there |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the lens and its label, of the output list (`parseRoutes`: order, the output in use, unknown names, bad data), of the token request in the app, and of the token server (the passcode, the room and name checks, the seat, and the token's room, identity and grants). `npm run typecheck` checks the app and the tests; `ci.sh` runs all of them.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
