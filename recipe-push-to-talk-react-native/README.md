# Push-to-talk in React Native

A walkie-talkie channel on a phone: everyone starts muted and talks while holding a large **Hold to talk** button. **Lock open** keeps the microphone on for a longer turn. A short vibration says when the microphone opens and closes, sliding the finger off the button lets go, and leaving the foreground closes the microphone. A green **Talking** badge shows on each person's row while their microphone is open, yours included. The channel is an audio room: the token allows the microphone only. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a small Node.js server in `server/` hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 660 hours a month of a ten-person channel during the beta** (audio only), and the free allowance alone about 330 hours after it. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-push-to-talk-react-native%2Fserver&project-name=recipe-push-to-talk-react-native&repository-name=recipe-push-to-talk-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/ptt.ts`](src/ptt.ts) | `createPushToTalk()`: open while the button is held or the lock is on, the mute calls in order, `away()` for the background; and who is talking |
| [`App.tsx`](App.tsx) | Joins muted, the `Pressable` with `onPressIn` and `onPressOut`, the vibration, the `AppState` listener, and the Talking badges from `trackMuted` |
| [`src/token.ts`](src/token.ts) | Asks the token server for a token, and again with the seat when the SDK reconnects (`getToken`) |
| [`src/JoinForm.tsx`](src/JoinForm.tsx) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token for an audio room that allows the microphone only |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Microphone, network and vibration permissions (no camera) |
| [`Info.plist`](ios/PushToTalk/Info.plist) | Why the app uses the microphone |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-push-to-talk-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-push-to-talk-react-native` folder:

   ```sh
   npm install
   ```

   Android emulator, or a phone on USB: forward its port 3001 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches the token server at `127.0.0.1:3001`.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. Allow the microphone, enter your name and the passcode, and tap **Join**. Run the app on a second emulator or simulator with the same room. Use headphones. Hold the button in one app while you talk: the **Talking** badge appears on your row in the other, and goes when you let go.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-push-to-talk-react-native/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it and the room), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant. The token has `maxResolution: 'audio'` and `sources: ['microphone']`: video cannot be published in the room, and it is billed as audio.
2. **Published once, muted at once.** After joining, the app calls `publishMicrophone()` and then `setMuted('microphone', true)`, so the channel starts silent. Talking only calls `setMuted('microphone', false)` and back: the track stays published, the change takes effect at once and nothing is negotiated again.
3. **Holds, not a flag.** `createPushToTalk()` keeps a set of holds and a lock, and calls `setMuted` only when "anything holding?" changes. The calls run one after another, so a quick tap cannot end with the unmute applied after the mute.
4. **The button.** `Pressable`'s `onPressIn` presses and `onPressOut` releases. Sliding the finger off the button past its retention area fires `onPressOut` too, so the microphone does not stay open by accident. Each change buzzes with `Vibration`: longer when the microphone opens, shorter when it closes.
5. **Nothing left open.** `AppState` turning `background` or `inactive` (Home, an incoming call, the lock screen) calls `away()`, which lets go of the button and the lock: a press-out may never come while the app is not in front.
6. **Who is talking.** `trackMuted` fires on mute and unmute for every publication, yours included. Each row reads its microphone publication's `muted`; people who were already in the room come from `room.remoteParticipants` when you join.
7. **When the server mutes you.** A host can mute your microphone through the REST API. Unmuting is then refused with `forbidden`, and the app says that only the server can lift it.

## Before you go live

- **The app decides, not the server.** Anyone can change their own app and stay unmuted. If some people must never be heard, give them a token with `publish: false` in `server/api/token.js`. For a moderator who must silence someone, mute their microphone from your server with the REST API (`participants.mute` in `@purpleume/server`); only the server can lift that mute.
- **One speaker at a time.** Two people can press at the same moment. If your channel needs a strict floor, let your server grant it before the app unmutes.
- **Talking with the screen off.** The microphone works while the app is in front. To keep a channel open in the background, set up the `audio` background mode on iOS and a foreground service on Android.
- **iOS vibration.** `Vibration.vibrate` ignores the duration on iOS and buzzes for about 400 ms. For a lighter tap, use a haptics library.
- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the Vercel button or Railway) and put its `https://` address in `TOKEN_SERVER` in [`src/token.ts`](src/token.ts). Put the address in the app, never the API key secret or the passcode.
- **Plain HTTP.** `http://` to `127.0.0.1` works here because React Native allows clear text in debug builds on Android, and `NSAllowsLocalNetworking` allows it on iOS. Your real server uses `https://`; remove `NSAllowsLocalNetworking` before you ship.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS. Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not reach the token server at ...` | Start `npm run dev` in `server/`. On Android, run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts or the cable is unplugged |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Set PURPLEUME_API_SECRET on the server` or `Set CALL_PASSCODE on the server` | Fill in `server/.env` (a passcode of at least 12 characters) and restart `npm run dev` |
| The microphone closes while you still hold the button | Your finger slid off the button, or the app left the foreground; press again |
| `The host muted your microphone` | Your server muted the track through the REST API. Only the server can unmute it |
| `Allow the microphone to talk in the channel.` | Allow the microphone for the app in the system settings |
| `device_permission_denied` | Allow the microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` in an Android build on Windows | The native build nests deep folders. Clone the repository into a short folder such as `C:\src` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of `ptt.ts` (press and release, repeats, the lock, leaving the foreground, the order of slow calls, a refused unmute, who is talking), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the audio room and the microphone-only grant, `GET /healthz`). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests, and `bash ci.sh` runs all of it.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/).
