# React Native: a watch party with camera bubbles

The [watch party](../watch-party/) as a phone app. A host starts a party with the URL of a video file and shares the invite; friends open it in the app or in a browser, and everyone watches the same video in step, with round camera bubbles under the player, five reactions, and push to talk while the film plays. Each phone plays the video itself with [`react-native-video`](https://github.com/TheWidlarzGroup/react-native-video); purpleUMe carries the cameras and the microphones, and room messages carry the playback state. The app talks to the server of the `watch-party` example, unchanged, and speaks the same playback messages as its web page, so phones and browsers are in the same party.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=watch-party&project-name=watch-party&repository-name=watch-party&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server, the `watch-party` folder, with its web page. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Start a party and share the invite, join with an invite and a name, the player, the playback messages, drift correction, reactions, the camera bubbles and the microphone, with `@purpleume/react-native` |
| [`src/playback.ts`](src/playback.ts) | The playback rules of the web page, unchanged: messages in and out, the expected position, drift, which answer to a late joiner counts, the microphone |
| [`src/session.ts`](src/session.ts) | Calls the server's `/api/party` and `/api/token`, the token for reconnecting with the same seat, the invite from a link, the links to share |
| [`src/words.ts`](src/words.ts) | What the app says about errors and about leaving, and the clock |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions, and the `purpleume-watchparty://` link |
| [`ios/WatchParty/Info.plist`](ios/WatchParty/Info.plist) | Why the app uses the camera and the microphone, and the `purpleume-watchparty://` link |
| [`../watch-party/`](../watch-party/) | The server: the host passcode, the signed invite, the tokens with the `message` grant and `maxResolution: '720p'` |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, the URL of a video file the phone can play (MP4 with H.264), and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture), [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1 and `react-native-video` 6.20.0, native modules, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `watch-party` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/watch-party
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET` and a passcode of 12 characters or more as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `watch-party-react-native` folder:

   ```sh
   cd purpleume-examples/watch-party-react-native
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

4. Open http://localhost:3000 in a browser, type the passcode and the video URL, and click **Start a party**. Copy the invite link, join with your name.
5. In the app, paste the invite link, type a name and tap **Join the party**. Press **Play** on either side: the other plays from the same position. Tap the bar, pause from the other side, or send a reaction. Use headphones or mute the speakers.

The app can start the party too: fill in **Start a party** with the passcode and the video URL. It shows two links to send, one that opens the app (`purpleume-watchparty://join#invite=...`) and one for the web page. On Android, try the app's link with `adb shell am start -a android.intent.action.VIEW -d "purpleume-watchparty://join#invite=..."`.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the others see your initial in your bubble.

## How it works

1. **The invite.** The server signs the room name and the video URL into the invite. The web page's link carries it after `#invite=`; the app takes it from that link, from its own `purpleume-watchparty://` link (`Linking`), or alone. `POST /api/token` with the invite and a name returns a token for that room only, the room, the video URL, the identity and a "seat".
2. **The token.** The grants are written out by the server: camera and microphone, subscribe, and `message: true` for the playback and reaction messages, with `maxResolution: '720p'`. When the SDK asks for a new token while reconnecting (`getToken`), the app sends the seat, so it comes back with the same identity.
3. **The film stays out of the call.** Every phone and browser loads the same file from its URL. Only the playback state moves through the room. Cameras are captured at 640x360 and the app connects with `Room.connect(token, { getToken, messages: true, adaptiveStream: true })`, so each small bubble receives a small layer and the cameras leave the bandwidth to the film.
4. **Whole states, not changes.** Play, pause, ±10 s and a tap on the bar all send `{"t":"state","playing":true,"position":31.2}` on the `playback` topic with `sendMessage`. A receiver applies it at once and remembers when it arrived, so it knows where the film should be a moment later. The latest message wins.
5. **Late joiners.** When messages open (`messagesState` becomes `open`, again after a reconnect), the app sends `{"t":"hello"}`. Everyone in step answers with the current state, `reply: true` and `to` set to the newcomer, and the newcomer applies the first answer only. In an empty room nobody answers, and after two seconds the party starts paused at 0. A state that arrives before the video has loaded is applied in `onLoad`.
6. **Drift.** Every two seconds the app compares the player's position with the expected one and seeks when it is more than a second away.
7. **Reactions.** The buttons send one of five emoji on the `reaction` topic; only those five are shown when they arrive. Your own messages do not come back to you, so the app shows yours when it sends them.
8. **The microphone.** **Mute me while it plays** mutes your microphone while the film plays, and **Hold to talk** unmutes it while you hold it. **Mute** mutes it at any time. The app uses `setMuted`, so the track stays published and the change is immediate. A mute from the server cannot be lifted by the app, and it says so.

## Before you go live

The points of the [`watch-party` example](../watch-party/README.md#before-you-go-live) apply here too: who may start a party, who may join, the rights to the video, the room size and the request limit. For the app:

- **The server address.** Deploy the server (the button above, or Render with its `render.yaml`) and set `SERVER` in [`App.tsx`](App.tsx) to its `https://` address. The web link the app shares is built from it. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and `NSAllowsLocalNetworking` on iOS.
- **The app's link.** A custom scheme can be claimed by any app on the phone. For links that open your app and fall back to the web page, use Android App Links and iOS Universal Links on your server's domain, with the invite in the fragment as now.
- **The video.** Use `https://` URLs of files you have the rights to share. Phones play MP4 with H.264 everywhere; HLS (`.m3u8`) also works with `react-native-video`, but the web page plays only what the browser plays.
- **In the background.** When the app goes to the background, the camera stops; the film pauses on the phone only, and catches up with the party when the app comes back.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the party server` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Paste the invite link.` | The link was cut off: copy the whole link |
| `invite: not a party of this server` | The link is from another server, or the server's API key secret changed since the invite was made |
| `wrong passcode` | Type the value of `HOST_PASSCODE` |
| `The video does not play here.` | Open the video URL in the phone's browser; the format must be one the phone plays |
| The reaction buttons are grey | Messages are not open yet; they open a moment after the app joins, and again after a reconnect |
| `Allow the camera and the microphone` | Allow both for the app in the system settings; you can still watch and hear the others |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (starting a party, joining, a fresh token for the same seat, the server's errors, an unreachable server), of the invite from each kind of link and the links to share, of the playback rules (messages checked on the way in, the expected position, drift, late joiners, push to talk) and of the messages the app shows. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both after `npm ci`.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/).
