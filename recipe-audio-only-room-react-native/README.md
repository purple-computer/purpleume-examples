# An audio-only voice room in React Native

A React Native voice room: a list of members with who has the microphone on and who is muted, **Mute**, **Speaker** and **Leave**. The token server signs every token with `maxResolution: 'audio'` and the microphone as the only source, so the room carries sound only and its minutes are billed at the audio rate. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native), asks for the microphone permission only, and moves the sound between the speaker and the earpiece with [`react-native-incall-manager`](https://www.npmjs.com/package/react-native-incall-manager).

**On the Pro plan, the free allowance and the beta credit cover about 660 hours a month of a ten-person voice room during the beta** (audio only), and the free allowance alone about 330 hours after it. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-audio-only-room-react-native%2Fserver&project-name=recipe-audio-only-room-react-native&repository-name=recipe-audio-only-room-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The join form (`join()`: microphone permission, connect, publish the microphone) and the voice room |
| [`src/members.ts`](src/members.ts) | The member list: state of each microphone, order, the line under the title |
| [`src/tokenClient.ts`](src/tokenClient.ts) | Asks the token server for a token, and again when the SDK reconnects |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs an audio-only token with `@purpleume/server` |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml), [`Info.plist`](ios/VoiceRoom/Info.plist) | The microphone, and no camera |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go. With Expo, use a [development build](https://docs.expo.dev/develop/development-builds/introduction/) with the `@config-plugins/react-native-webrtc` config plugin, as in the [`expo`](../expo/) example.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-audio-only-room-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-audio-only-room-react-native` folder and start it:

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

4. Enter the passcode, keep the room `voice-demo` and tap **Join**. Join from a second emulator or phone to have someone to talk to. Use headphones.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-audio-only-room-react-native/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token with `maxResolution: 'audio'` and `grants.sources: ['microphone']`. The first participant fixes a room's resolution, and a token with another value is refused (`forbidden`, `room_resolution_mismatch`), so every token of these rooms says `audio`. The answer carries a seat that the app sends back for a fresh token, so a reconnection stays the same participant.
2. **The permission.** Only the microphone: Android asks with `PermissionsAndroid` before joining, iOS asks the first time the microphone starts. The manifest and `Info.plist` declare no camera.
3. **Joining.** `Room.connect(token, { getToken })` and `localParticipant.publishMicrophone()`. A camera would be refused with `forbidden`: the token does not allow it.
4. **The list.** The room re-renders after its events and reads `remoteParticipants`. Each member's microphone publication gives "Microphone on", "Muted", or "Listening" without a microphone. Received audio plays by itself.
5. **The speaker.** `InCallManager.start({ media: 'audio' })` sets up the call's audio session; the app starts on the speaker, and **Speaker** moves the sound to the earpiece, or to a connected headset, with `setForceSpeakerphoneOn`. InCallManager holds a wake lock during the call, so `AndroidManifest.xml` lists `android.permission.WAKE_LOCK`; without it the app closes the moment the call starts.
6. **Mute, reconnecting, leaving.** **Mute** calls `setMuted` on your microphone. While the SDK reconnects after a network change, `room.state` is `reconnecting` and the line under the title says so. **Leave** calls `room.disconnect()`. A room closed by a spending limit ends with the reason `spending_limit`, and the app says so.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Put the address there, never the API key secret or the passcode. Plain `http://` to your computer works because Android allows it in debug builds and `NSAllowsLocalNetworking` allows it on iOS; remove `NSAllowsLocalNetworking` before you ship.
- **With the screen locked.** For a voice room people keep running in their pocket, add the `audio` background mode on iOS and a foreground service with the microphone type on Android, and test with the screen off.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` in `src/config.ts` to the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Allow the microphone to talk in the room.` | Allow the microphone for the app in the system settings |
| `forbidden` with `room_resolution_mismatch` | A room of the same name is open with video tokens. Use another room name |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` when building on Windows | Clone into a short folder such as `C:\src`, or map this folder to a drive letter with `subst` and build from there |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the member list (state, order, the line under the title), of the token request in the app, and of the token server (the passcode, the room and name checks, the seat, and `maxResolution: 'audio'` with the microphone only). `npm run typecheck` checks the app and the tests; `ci.sh` runs all of them.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [concepts: room resolution](https://purpleume.com/docs/concepts/).
