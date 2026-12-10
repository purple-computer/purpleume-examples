# Expo: online meet-and-greet, the fan's app

The fans' side of the [online meet-and-greet](../fan-meeting/) as an Expo app. A fan pastes the ticket link (or opens the app's link), types the name the talent will see, and waits in the queue. When the fan's turn comes, the app joins the talent's room, shows the talent large and the fan small, and counts down; when time is up the server removes the fan and the app says thank you. The talent and the staff stay on the server's web page. The screens are [Expo Router](https://docs.expo.dev/router/introduction/) files, and the call runs on [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) in a [development build](https://docs.expo.dev/develop/development-builds/introduction/). The app talks to the server of the `fan-meeting` example, unchanged, so fans in the app and fans in a browser wait in one queue.

The same use case in other stacks: [Next.js](../fan-meeting), [Flutter](../fan-meeting-flutter), [Laravel](../fan-meeting-laravel), [Nuxt](../fan-meeting-nuxt).

**On the Pro plan, the free allowance and the beta credit cover about 134 hours of turns a month during the beta** (the talent and one fan, the fan's video moderated), and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated camera: that many hours of turns. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fan-meeting&project-name=fan-meeting&repository-name=fan-meeting&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20talent%20and%20the%20staff&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `fan-meeting` folder, with an Upstash Redis database for the tickets and the queue. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`app/_layout.tsx`](app/_layout.tsx) | The Expo Router stack around the two pages |
| [`app/index.tsx`](app/index.tsx) | The ticket: its link or code, and the fan's name; `fanmeeting://?code=<code>` fills in the code |
| [`app/turn.tsx`](app/turn.tsx) | Asks the server every two seconds: the place in the queue, the turn, or thank you |
| [`components/TurnCall.tsx`](components/TurnCall.tsx) | The turn: joins the talent's room, publishes the camera and microphone, the countdown |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/redeem`, `/api/turn` and `/api/token` |
| [`src/turn.ts`](src/turn.ts) | The ticket code in a link, which screen a turn means, the end time and the countdown |
| [`src/config.ts`](src/config.ts) | The server's address, from `EXPO_PUBLIC_SERVER_URL` |
| [`app.json`](app.json) | Camera and microphone permissions, and the `fanmeeting` scheme for ticket links |
| [`../fan-meeting/`](../fan-meeting/) | The server, and the talent's and the staff's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so it runs in a development build, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `fan-meeting` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fan-meeting
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `fan-meeting-expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/fan-meeting-expo
   npm install
   ```

   Android emulator: forward the emulator's port 3000 to your computer, then build.

   ```sh
   adb reverse tcp:3000 tcp:3000
   npx expo run:android
   ```

   iOS Simulator, on a Mac (the simulator reaches your computer directly):

   ```sh
   npx expo run:ios
   ```

   `expo run` generates the `android` and `ios` folders with `expo prebuild`, builds the app, installs it and starts the dev server. Afterwards, `npm start` is enough as long as you change JavaScript only.

4. As the talent, open http://localhost:3000/talent in a browser, sign in with the passcode, press **Start the event** and issue a ticket of 60 seconds. Copy its link.
5. In the app, paste the link, type a name and tap **Join the queue**. The fan is called at once, joins, and both screens count down; at zero, the app says thank you. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the talent sees no picture from you there.

## How it works

1. **The ticket.** The staff issue tickets on the web page; each has a secret code. The app reads the code from what the fan pastes (the code, the web link `/?code=<code>`, or the app's link `fanmeeting://?code=<code>`, which opens `app/index.tsx` with the code filled in). `POST /api/redeem` puts the ticket in the queue and keeps the code in a cookie; React Native keeps cookies like a browser does and sends them back with every `fetch` to the same address.
2. **The queue moves with the polls.** The app asks `GET /api/turn` every two seconds, as the fans' web page does, and each request lets the server move the event on. The answer is the place in the queue, the turn, or `used`.
3. **Your turn.** Only now does `POST /api/token` answer: a token for the talent's room with the fan's own identity, the camera and the microphone, `message: false`, and moderation on, valid 60 seconds for joining. The app asks for the camera and microphone on Android, joins with `Room.connect(token, { getToken, messages: true })` and publishes both. The talent is the participant `talent`: large on the screen, the fan in a corner.
4. **The countdown starts in the room.** When the server sees the fan in the room, it sets the end time and sends it on the topic `turn` with the REST API. The app hears it through the `message` event (with `messages: true`; the fan's token cannot send, only receive), and the next polls bring the same time. The app corrects for the difference between the phone's clock and the server's.
5. **Time up.** The server removes the fan with `participants.remove(..., { ban: true })`. The room ends for the app (`disconnected`), the next poll says `used`, and the app says thank you. A fan who was called but did not join within 45 seconds keeps the ticket and goes back to the ticket page with a note.
6. **Moderation.** The token turns moderation on for the fan's camera. A flagged video is covered for the talent, and the fan's own preview says that it was hidden.

## Before you go live

The obligations of the [`fan-meeting` example](../fan-meeting/README.md#before-you-go-live) apply here too. For the app:

- **The server address.** Deploy the server (the button above), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_SERVER_URL=https://your-fan-meeting.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret or the passcode.
- **Telling the fan the turn is near.** Fans keep the app open in the queue. To let them put the phone down, store each fan's Expo push token with the ticket, and send a push notification from the server when the fan is second in the queue.
- **Ticket links that open the app.** `fanmeeting://` links open the app only where it is installed. To open the `https://` ticket links in the app, set up [Android App Links and iOS universal links](https://docs.expo.dev/linking/overview/) for your server's domain.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only. Keep the app on one address.
- **Release builds** need your signing key on Android and your team on iOS; [EAS Build](https://docs.expo.dev/build/introduction/) can manage both. Plain `http://` to `127.0.0.1` works in development builds only.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `This ticket is not valid.` | Issue a new ticket on the talent page; tickets in memory are lost when the server restarts |
| `This ticket has been used.` | Each ticket is good for one turn |
| Always "You are number 1 in the queue" | Press **Start the event** on the talent page, and keep the talent page open |
| `It is not your turn.` | The turn moved on before the app joined; wait for the next poll |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Clone the repository into a short folder such as `C:\src` and build there |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (redeem, turn and token, all with the cookie; a ticket the server does not know), of the ticket code read from a link, of which screen a turn means, and of the end time and the countdown. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/).
