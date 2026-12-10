# React Native: group video meeting on Android and iOS

The [group video meeting](../group-video-call/) as a phone app. Someone creates a meeting with the host passcode and sends the id around; everyone who enters it with a name joins the same grid, which changes its columns as people come and go and has pages past nine people. A screen shared from a browser takes the large area, and a tap on a tile puts that person large on your phone. The app talks to the server of the `group-video-call` example, unchanged: meeting ids, the attendee cookie and the tokens stay there, so phones and browsers on that server's meeting page are in the same meeting.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=group-video-call&project-name=group-video-call&repository-name=group-video-call&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20that%20creates%20meeting%20links&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server, the `group-video-call` folder, with its meeting page for browsers. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | New meeting, join with a name, then the call: the grid with pages, the large area, mute, camera, flip and leave, with `@purpleume/react-native` |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/meetings`, `/api/meetings/<id>/join` and `/api/meetings/<id>/token`, and reads a pasted meeting link |
| [`src/layout.ts`](src/layout.ts) | Columns and pages of the grid, what takes the large area, the connection dot |
| [`src/words.ts`](src/words.ts) | What the app says about errors and the end of a meeting |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/GroupVideoCall/Info.plist`](ios/GroupVideoCall/Info.plist) | Why the app uses the camera and the microphone |
| [`../group-video-call/`](../group-video-call/) | The server: meeting ids, the attendee cookie, the tokens, and the meeting page for browsers |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `group-video-call` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `group-video-call-react-native` folder:

   ```sh
   cd purpleume-examples/group-video-call-react-native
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

4. In the app, type the host passcode and tap **New meeting**: the meeting id appears in the field below. Type your name and tap **Join**.
5. To have someone in the meeting, open http://localhost:3000/m/ followed by the meeting id in a browser on the same computer, type another name and press **Join**. Press **Share screen** there: the phone shows the screen large with the cameras in a strip below. Use headphones or mute the speakers.

The other way round works too: create the meeting on http://localhost:3000, and paste the meeting link into the app. The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the others see no picture from you there.

## How it works

1. **Meeting ids without a database.** The server makes a meeting id from ten random characters and a MAC of them, with a key derived from your API key secret, and the room is `meet-<random part>`. A made-up id gets `no such meeting`. The app accepts the id or the browser's meeting link (`.../m/<id>`) and reads the id out of it.
2. **Same attendee, every request.** `POST /api/meetings/<id>/join` with a name makes a random identity and keeps it, with the meeting id and the name, in a signed, HTTP-only cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address, so the app needs nothing of its own for this. The app never picks a room or an identity.
3. **The token.** `POST /api/meetings/<id>/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `AccessToken.mint`, valid for ten minutes. `Room.connect(token, { getToken, adaptiveStream: true })` joins; `getToken` calls the same route when the SDK has to reconnect. The room starts when the first person joins and ends when the last one leaves.
4. **Joining.** Android asks for the camera and microphone first; iOS asks the first time the camera starts. Without them the app stays in the meeting, sees and hears the others, and says so. The app publishes the camera (front, simulcast) and the microphone. Received audio plays by itself.
5. **The grid.** The screen redraws from `room.localParticipant` and `room.remoteParticipants` after each room event. A `FlatList` with `numColumns` lays out `ceil(sqrt(n))` columns and nine tiles per page ([`src/layout.ts`](src/layout.ts)); `numColumns` cannot change on a mounted list, so the list gets a new `key` when the number of columns does. Each tile is a `VideoView` with the name, **(muted)** while the microphone is muted, and a dot from the participant's `connectionQuality`.
6. **The large area.** When someone in a browser shares a screen, their `screen` publication takes the large area on every phone, fitted with `objectFit="contain"`, and all cameras move to a strip below. Without a screen, a tap on a tile puts that person large on this phone only; a second tap goes back to the grid. The strip passes `visible` to each `VideoView` from `onViewableItemsChanged`, so with `adaptiveStream` the tiles scrolled out of view receive the lowest layer.
7. **Mute, camera, flip, leave.** **Mute** and **Camera off** call `setMuted`: the track stays published and sends nothing. While the server mutes one of your tracks, unmuting fails with `forbidden` until the server lifts it. **Flip** unpublishes the camera and publishes the other one with `facingMode`. **Leave** calls `room.disconnect()`. While the SDK restores a lost connection the app shows a banner, and `limit_exceeded` (the room is full for your plan) becomes a sentence.

## Before you go live

The points of the [`group-video-call` example](../group-video-call/README.md#before-you-go-live) apply here too: your sign-in in place of the host passcode, meeting ids that last until you change the API key, the room size of your plan and a spending limit. For the app:

- **The server address.** Deploy the server (the button above, or Render with its `render.yaml`) and set `SERVER` in [`App.tsx`](App.tsx) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and `NSAllowsLocalNetworking` on iOS.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then. Keep the app and the server on one address: a cookie belongs to the address that set it.
- **Screen sharing.** The React Native SDK does not share the phone's screen yet. People present from a browser, and the app shows what they share.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the meeting server` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `group-video-call/.env.local` and restart the server |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Paste a meeting link or id.` or `no such meeting` | The id is incomplete, or it was made with another API key |
| `enter your name first` | The cookie expired after 12 hours or the app was reinstalled. Tap **Join** again |
| `This meeting is full for the plan of the account that runs it.` | The room is full for your plan: 10 participants on Free, 25 on Pro, 100 on Business |
| `Allow the camera and the microphone` | Allow both for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie, the body of each, the server's errors, an unreachable server), of reading a meeting id from a link, of the grid's columns and pages, of what takes the large area, and of the messages the app shows. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both after `npm ci`.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/).
