# Text chat in a React Native video call

A chat under the video of a phone call: everyone in the room types lines, and they arrive for everyone else in the call. The app connects with `messages: true`, keeps the lines of the `chat` topic in state, shows them in an inverted `FlatList` with the newest line just above the composer, and sends with `room.sendMessage`; `KeyboardAvoidingView` keeps the composer above the keyboard. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a small Node.js server in `server/` hands out connection tokens with the `message` grant.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-messages-chat-react-native%2Fserver&project-name=recipe-messages-chat-react-native&repository-name=recipe-messages-chat-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/chat.ts`](src/chat.ts) | `ChatLine`, the draft check (1 to 4096 bytes of UTF-8), the newest 200 lines, sending / sent / not sent, and when the composer is enabled |
| [`App.tsx`](App.tsx) | Joins with messages on, listens to `message` and `messagesState`, sends with `room.sendMessage`, and draws the video strip, the lines and the composer |
| [`src/token.ts`](src/token.ts) | Asks the token server for a token, and again with the seat when the SDK reconnects (`getToken`) |
| [`src/JoinForm.tsx`](src/JoinForm.tsx) | The join form: your name, the room and the passcode |
| [`server/api/token.js`](server/api/token.js) | `POST /api/token`: checks the passcode, the room and the name, and signs a token for the camera, the microphone and messages |
| [`server/server.mjs`](server/server.mjs), [`server/app.mjs`](server/app.mjs) | The same function in a small Node server with `GET /healthz`, for your computer and for Railway |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and the Railway settings |
| [`AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions, and `adjustResize` so the keyboard pushes the composer up |
| [`Info.plist`](ios/MessagesChat/Info.plist) | Why the app uses the camera and the microphone |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-messages-chat-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-messages-chat-react-native` folder:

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

4. Allow the camera and microphone, enter your name and the passcode, and tap **Join**. Run the app on a second emulator or simulator with the same room, type a line and tap **Send**. Use headphones or mute the speakers.

### On Railway

Create a service from your copy of this repository with the root directory `recipe-messages-chat-react-native/server`. [`railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `CALL_PASSCODE` in the service's variables.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it and the room), and `TokenClient` sends it back when the SDK asks for a fresh token (`getToken`), so a reconnect stays the same participant. The token carries `grants: { ..., message: true }`. Without the grant the participant can read but not send: `localParticipant.permissions.canSendMessages` is `false`, and the composer says so.
2. **Messages on.** `Room.connect(token, { getToken, messages: true })` opens a second WebSocket for messages next to the call. Whatever happens to it, the call goes on.
3. **When to send.** `Room.connect` does not wait for the messages: `room.messagesState` starts as `connecting`, and the `messagesState` event says when it is `open`. The composer is enabled only while it is `open` and the token allows sending; `sendMessage` would reject with `not_connected` otherwise.
4. **Receiving.** A `message` listener keeps the `chat` topic and appends a `ChatLine` with the sender's name (`participant?.name`, else `from.identity`), or **Server** when `from` is absent (a message your server sent through the REST API). Other topics can share the room without showing up in the chat.
5. **Sending.** `send` adds the line as **sending** and awaits `room.sendMessage(text, { topic: 'chat' })`; the line becomes **sent**, or **not sent** when it rejects. Your own lines do not come back as a `message` event.
6. **Drawing.** The list is an inverted `FlatList` of the lines, newest first, so the newest line sits above the composer without scrolling by hand. Each line is a memoized row with a stable key, and the video strip listens to video events only, so a new line re-renders neither the other lines nor the video. On iOS `KeyboardAvoidingView` adds padding for the keyboard; on Android the window resizes itself (`adjustResize`).

## Before you go live

- **History.** Messages are not stored: they reach whoever has messages open at that moment, and lines sent while the message connection reconnects (or while the app is in the background) are missed. Save the conversation through your server if people need it later.
- **What is checked.** Moderation checks video only. Chat text reaches the others as typed; filter it on your side if your app needs that.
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
| The composer stays on **Connecting the chat...** | The message connection is not open yet; it reconnects by itself. Check your network or run the [network test](https://purpleume.com/network-test/) |
| **Your token does not allow sending messages** | The token has `message: false`; see `server/api/token.js` |
| A line stays **not sent** | Join with `logLevel: 'debug'` in `Room.connect` and read the Metro log |
| Lines from another app do not show | Send them on the `chat` topic |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` in an Android build on Windows | The native build nests deep folders. Clone the repository into a short folder such as `C:\src` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the chat (the draft limit in UTF-8 bytes, the newest lines, sending / sent / not sent, the line for a message and its sender, other topics, when the composer is enabled and its hints), of the app's token request (the passcode in a header, the seat sent back for a fresh token, the errors) and of the token server (the passcode, the room and name checks, the seat, the `message` grant, `GET /healthz`). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests, and `bash ci.sh` runs all of it.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/).
