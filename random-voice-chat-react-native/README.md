# React Native: anonymous random voice chat

The [anonymous random voice chat](../random-voice-chat/) as a phone app. Tap **Talk**, be paired with a stranger and hear each other: no camera, no names, only a random nickname and colour for each call. **Next** moves on to someone new, **Report** removes the stranger and keeps their device out of matching for a day, **Mute** silences your microphone, and five reactions float up on both phones. The call lives in a [Zustand](https://github.com/pmndrs/zustand) store. The app talks to the server of the `random-voice-chat` example, unchanged: matching, the voice-only tokens and the bans stay there, so a phone and a browser on that server's page are paired with each other.

**On the Pro plan, the free allowance and the beta credit cover about 3,300 hours of these calls a month during the beta** (two people, audio rooms are priced as audio), and the free allowance alone about 1,600 hours after it. Audio is not moderated, so nothing is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-voice-chat&project-name=random-voice-chat&repository-name=random-voice-chat&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `random-voice-chat` folder, with an Upstash Redis database for the queue and the bans. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The rules, the call screen with both nicknames, the reaction buttons, Talk, Mute, Next, Report and Stop, with `@purpleume/react-native` |
| [`src/call.ts`](src/call.ts) | The Zustand store: searching, connecting, talking, the stranger leaving or dropping, being reported, mute and reactions |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/match`, `/api/token`, `/api/leave` and `/api/report` |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Microphone and network permissions; no camera |
| [`ios/RandomVoiceChat/Info.plist`](ios/RandomVoiceChat/Info.plist) | Why the app uses the microphone, and the audio background mode |
| [`../random-voice-chat/`](../random-voice-chat/) | The server: the device cookie, the queue, voice-only tokens, the bans |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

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

3. In another terminal, install the app from the `random-voice-chat-react-native` folder:

   ```sh
   cd purpleume-examples/random-voice-chat-react-native
   npm install
   ```

   Android emulator: forward the emulator's port 3000 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3000 tcp:3000
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches your computer directly.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. Open http://localhost:3000 in a browser, accept the rules and press **Talk**. In the app, accept the rules and tap **Talk**. The two are paired, each under a nickname, and hear each other. Use headphones or mute the speakers.

Reactions go between two phones: the web page of the example does not show them.

## How it works

1. **Same device, every request.** The first `POST /api/match` gives the app an anonymous device id in an HTTP-only cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address (`credentials: 'include'`), so the app needs nothing of its own for this. The identity in the room is an HMAC of that id, made by the server.
2. **Matching.** The store asks `/api/match` once a second (every five seconds when the server says to slow down). The answer is a wait, a ban or a match with a token, the nickname and the colour.
3. **An audio room.** The server mints the token with `maxResolution: 'audio'` and `sources: ['microphone']`, so the room carries voice only and is priced as audio. The app asks for the microphone (Android at run time; iOS on the first call) and never for the camera, joins with `Room.connect(token, { getToken, messages: true })` and publishes the microphone. The stranger's voice plays by itself.
4. **The stranger.** Their nickname comes from the token's name and their colour from its `metadata`. `trackMuted` shows **(muted)** next to the nickname. When they leave (`participantLeft` with `left`) the app searches again by itself; when their network drops (`timeout`) it waits 20 seconds for them to come back. If nobody arrives within 15 seconds of the match, the app moves on.
5. **Next, Stop and Report.** Next and Stop leave the room with `disconnect()` and tell `/api/leave`, so the server takes you out of the call and the queue. Report sends nothing about the stranger: the server knows who you are talking to, bans their device (and address) from matching for a day and removes them with `participants.remove(..., { ban: true })`. The stranger's app sees `disconnected` with `kicked` and stops.
6. **Reactions.** `sendMessage(emoji, { topic: 'reaction' })` sends one of five emoji to the room; the store shows only emoji from that list, from a participant.
7. **The store.** Every search and call gets a number. An answer from the server or an event of an older call is dropped, so a quick **Next** never connects two rooms at once. The room object changes in place, so room events bump a counter that the screen reads.
8. **In the background.** iOS keeps the call going with the audio background mode. Android stops giving the microphone to an app in the background unless it runs a foreground service, so there the app leaves the call when it goes to the background.

## Before you go live

The points of the [`random-voice-chat` example](../random-voice-chat/README.md#before-you-go-live) apply here too: terms and age, reports, device bans, a spending limit. For the app:

- **The server address.** Deploy the server (the button above, or Render with its `render.yaml`) and set `SERVER` in [`App.tsx`](App.tsx) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and `NSAllowsLocalNetworking` on iOS.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then. Reinstalling the app clears the cookie and gives a new device id: if your users sign in, ban the account instead.
- **Calls in the background on Android.** To keep talking with the screen off, run a foreground service of type `microphone` while the call lasts.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| Always "Looking for someone..." | Nobody else is searching: press **Talk** on the server's page in a browser |
| `Allow the microphone for this app` | Allow the microphone for the app in the system settings |
| `You cannot be matched right now` | You were reported. The ban lasts a day; restart the server to clear it on your computer |
| `You left the call when the app went to the background.` | Android: keep the app open during the call |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request is a POST with the cookie, the match answers, an unreachable server) and of the store with a stand-in room: matching and publishing the microphone, no permission, banned, the stranger leaving or dropping, being reported, Report, Mute, reactions and Stop. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both after `npm ci`.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/).
