# React Native: the fan's app for an online meet-and-greet

The fan's side of the [online meet-and-greet](../fan-meeting/) as a phone app. A fan enters the ticket code and the name the talent will see, waits in the queue, and when their turn comes joins the talent's room for a timed one-to-one talk. Both screens count down from the moment the fan is really in the room, the last ten seconds say it is time to say goodbye, and when time is up the server removes the fan and the app says thank you. purpleUMe checks each fan's video, and blurs or hides what it flags. The app talks to the server of the `fan-meeting` example, unchanged: the tickets, the queue, the clock and the tokens stay there, and the talent and the staff use its web page.

**On the Pro plan, the free allowance and the beta credit cover about 134 hours of turns a month during the beta** (the talent and one fan, the fan's video moderated), and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated camera: that many hours of turns. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fan-meeting&project-name=fan-meeting&repository-name=fan-meeting&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20talent%20and%20the%20staff&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `fan-meeting` folder, with an Upstash Redis database for the tickets and the queue, and its pages for the talent and the staff. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The ticket, the queue, the turn with the talent large and the countdown, and the thank-you screen, with `@purpleume/react-native` |
| [`src/turn.ts`](src/turn.ts) | The ticket code from a code or a ticket link, which screen to show, the end of the turn from the server's message or poll, the countdown |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/redeem`, `/api/turn` and `/api/token` |
| [`src/words.ts`](src/words.ts) | What the app says about errors |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/FanMeeting/Info.plist`](ios/FanMeeting/Info.plist) | Why the app uses the camera and the microphone |
| [`../fan-meeting/`](../fan-meeting/) | The server: tickets, the queue, `tick` (the countdown, the end of each turn, the next fan), the talent's and the staff's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `fan-meeting` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fan-meeting
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `fan-meeting-react-native` folder:

   ```sh
   cd purpleume-examples/fan-meeting-react-native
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

4. Open http://localhost:3000/talent in a browser, sign in with the passcode, press **Start the event** and issue a ticket of 30 seconds. You are the talent.
5. In the app, paste the ticket link (or only its code), type a name and tap **Join the queue**. The fan is called at once, joins, and both screens count down; at zero the app shows the thank-you screen. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the talent sees no picture from the fan there.

## How it works

1. **Same ticket, every request.** `POST /api/redeem` with the ticket code and a name puts the ticket in the queue and keeps the code in an HTTP-only cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address, so the app needs nothing of its own for this. The app accepts the code or the web page's ticket link (`/?code=...`) and reads the code out of it.
2. **The queue.** The app asks `GET /api/turn` every two seconds. The answer is the place in the queue or the turn, and each request moves the event on, so nothing has to wake the server up. The answer also carries the server's clock, and the app keeps the difference to its own for the countdown.
3. **Your turn.** Only during the turn does `POST /api/token` answer: a token for the talent's room with the identity `fan-<ticket id>`, the ticket's name, 60 seconds to join, the camera and the microphone, and `moderation: true`. The app asks for the camera and the microphone (Android at run time; iOS when the camera starts), joins with `Room.connect(token, { getToken, messages: true })` and publishes both.
4. **The countdown starts in the room.** When the server sees the fan in the room (`participants.list`), it gives the turn its end time and sends it on the topic `turn` with `rooms.sendMessage`. The app takes it only from the server (no `from`) and for its own identity, so both sides start the same countdown at once; the poll carries the same end time for a fan who missed the message. In the last ten seconds the countdown says it is time to say goodbye.
5. **Time up.** The server marks the ticket used and calls `participants.remove` with `ban: true`: the fan leaves the room, and the token cannot bring them back. The app sees `disconnected`, asks for its turn once more and shows the thank-you screen. A fan whose connection was lost for good while the turn goes on joins again.
6. **Moderation.** The fan's video is analysed whatever the project's default is. A flagged video is covered in its `VideoView` on the talent's side, and the app tells the fan when their own video is hidden.

## Before you go live

The points of the [`fan-meeting` example](../fan-meeting/README.md#before-you-go-live) apply here too: your checkout in place of **Issue tickets**, one tick at a time on several instances, lost connections, moderation actions, rate limits and a spending limit. For the app:

- **The server address.** Deploy the server (the button above, or Render with its `render.yaml`) and set `SERVER` in [`App.tsx`](App.tsx) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and `NSAllowsLocalNetworking` on iOS.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then.
- **Tickets in the app.** With your own checkout, put the tickets in the fan's account and let the app list them, instead of pasting a code.
- **Keep the app open.** The queue moves with the polls of the open app. When the system sends the app to the background, the camera stops; tell fans to keep the app open while they wait, or send a push notification when their turn is near.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the event server` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Paste the ticket code or the ticket link.` | The code is incomplete: paste the whole link from the talent's page |
| `This ticket is not valid.` after a restart | Without Upstash the tickets were in memory; issue new ones |
| `This ticket has been used.` | Each ticket is one turn |
| Nobody is called | The queue is paused on the talent's page, or the event was not started |
| The countdown does not start | The talent is not in the room, or the fan is still connecting; after 45 seconds the next fan is called and this one keeps the ticket |
| `Allow the camera and the microphone` | Allow both for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie, no ticket yet, no token outside the turn, used and invalid tickets, an unreachable server), of reading the ticket code from a link, of the screens for each state of the ticket, of the end of the turn from the server's message or the poll on the phone's clock, of the countdown and its warning, and of the messages the app shows. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both after `npm ci`.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/).
