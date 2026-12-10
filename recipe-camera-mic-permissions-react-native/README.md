# Ask for camera and microphone permissions in React Native

A React Native screen that stands before a video call and handles every answer to the permission dialogs: it explains and asks, offers to join with the microphone only when the camera is refused, sends the person to the system settings when the system will not ask again, and checks again when they come back. The call joins with a token that allows only what the person allowed, and says so in words when the device has no camera. It uses [`react-native-permissions`](https://www.npmjs.com/package/react-native-permissions) and [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a token server in `server/` signs the tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-mic-permissions-react-native%2Fserver&project-name=recipe-camera-mic-permissions-react-native&repository-name=recipe-camera-mic-permissions-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/permissionGate.ts`](src/permissionGate.ts) | `decide()` turns the two statuses into one state for the screen; the words for each state and for the SDK's device errors |
| [`App.tsx`](App.tsx) | The gate screen (`recheck()` on return to the app, `ask()`), and the call, which publishes what was allowed |
| [`src/tokenClient.ts`](src/tokenClient.ts) | Asks the token server for a token with the allowed sources |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs a token for the sources asked, `camera` and `microphone` at most |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`ios/Podfile`](ios/Podfile), [`Info.plist`](ios/CameraMicPermissions/Info.plist), [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | The permissions compiled into `react-native-permissions` on iOS, why the app uses the camera and the microphone, the Android permissions |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-mic-permissions-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-camera-mic-permissions-react-native` folder and start it:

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

4. Enter the passcode and tap **Allow camera and microphone**. Try the other answers too: refuse the camera, refuse twice on Android, turn a permission off in the settings while the app is open. The system remembers answers, so start each try from a fresh install (`adb uninstall com.example.cameramicpermissions`, or delete the app in the simulator).

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-camera-mic-permissions-react-native/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **Two systems, one state.** `react-native-permissions` answers `denied` (the system will still ask), `blocked` (only the settings can change it), `granted`, or `unavailable` (no such device, or an iOS restriction such as Screen Time). Android asks twice and then answers `blocked`; iOS asks once and any refusal is `blocked`. Before the first question both read `denied`. `decide(camera, microphone, asked)` maps that to five states: `ask`, `ready`, `microphoneOnly`, `askAgain` and `openSettings`, with `cameraBlocked` when only the settings can turn the camera on and `noCamera` when there is none.
2. **The gate.** Each state has one line and its buttons: **Allow camera and microphone**, **Ask again**, **Join without camera** with **Allow camera** or **Open settings** (`openSettings()`), or **Join**. The purpleUMe SDK never asks by itself: publishing without the permission fails with `device_permission_denied`.
3. **Back from the settings.** An `AppState` listener reads the statuses again with `check()` when the app becomes `active`, without a dialog.
4. **The token follows the answer.** The app sends `sources: ['camera', 'microphone']` or `['microphone']` with the passcode. The server accepts only a non-empty subset of those two and writes it into the token's grants, so a person who refused the camera joins with a token that cannot publish one.
5. **No camera.** `publishCamera()` rejects with `device_not_found` on a device without one, `device_in_use` when another app holds it. The call says so in words and goes on with the microphone. In the iOS Simulator, which has no camera, `publishCamera()` succeeds and sends no pictures.
6. **iOS builds.** `react-native-permissions` compiles only the permissions named in the `Podfile`: here `setup_permissions(['Camera', 'Microphone'])`. In a debug build, one left out shows the error "No permission handler detected".

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Put the address there, never the API key secret or the passcode. Plain `http://` to your computer works because Android allows it in debug builds and `NSAllowsLocalNetworking` allows it on iOS; remove `NSAllowsLocalNetworking` before you ship.
- **Your own words.** The usage strings in `Info.plist` are shown in the iOS dialog. Write what your app does with the camera, in your users' languages.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| The dialog does not appear again | The system remembers the answer. Use **Open settings**, or install the app again |
| `No permission handler detected` on iOS | Add the permission to `setup_permissions` in the `Podfile`, run `pod install` again and rebuild |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` in `src/config.ts` to the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `No camera found on this device.` | Expected on devices without a camera |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` when building on Windows | Clone into a short folder such as `C:\src`, or map this folder to a drive letter with `subst` and build from there |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of `decide()` (every pair of statuses that matters: before asking, refused once, refused for good, no camera, the microphone only), of the device error words, of the token request in the app, and of the token server (the passcode, the seat, and the sources: both, the microphone only, nothing else). `npm run typecheck` checks the app and the tests; `ci.sh` runs all of them.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
