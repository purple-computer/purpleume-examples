# Expo: dating app video call

A one-to-one video call between two matched people, as an Expo app for Android and iOS. One taps **Video call**; the other's phone shows the incoming call with **Accept** and **Decline** while the app is open; both join a room that only the two of them can enter. **Report** ends the call, removes the other person and keeps them from calling again. Video is moderated. The screens are [Expo Router](https://docs.expo.dev/router/introduction/) files, and the call runs on [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native) in a [development build](https://docs.expo.dev/develop/development-builds/introduction/). The app talks to the server of the [`dating-call-flutter`](../dating-call-flutter/) example, unchanged: it keeps the calls, signs the connection tokens and receives the moderation webhook, and the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../dating-call), [Nuxt](../dating-call-nuxt), [Laravel](../dating-call-laravel), [Flutter](../dating-call-flutter).

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=dating-call-flutter%2Fserver&project-name=dating-call-flutter-server&repository-name=dating-call-flutter-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server, the `dating-call-flutter/server` folder; add an Upstash Redis database to the Vercel project under **Storage** for the calls. The app is built on your computer or with EAS Build.

| File | What it does |
| --- | --- |
| [`app/_layout.tsx`](app/_layout.tsx) | The Expo Router stack around the two pages |
| [`app/index.tsx`](app/index.tsx) | Sign in as Alex or Sam, the two matched test users |
| [`app/phone.tsx`](app/phone.tsx) | Your matches, and asking the server about calls once a second: ringing, incoming with **Accept** and **Decline**, the call |
| [`components/CallScreen.tsx`](components/CallScreen.tsx) | The call: joins the call's room, the other person large and you small, the moderation notice, **Hang up**, **Report** |
| [`src/api.ts`](src/api.ts) | Calls the server's sign-in, call, accept, end, token and report routes, with the session as a bearer token |
| [`src/screens.ts`](src/screens.ts) | Which screen a call means, why it ended from each side, call errors in words |
| [`src/session.ts`](src/session.ts) | The one server client of the app, holding the session |
| [`src/config.ts`](src/config.ts) | The server's address, from `EXPO_PUBLIC_SERVER_URL` |
| [`app.json`](app.json) | Camera and microphone permissions |
| [`../dating-call-flutter/server/`](../dating-call-flutter/server/) | The server |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, and for Android, Android Studio with an emulator; for iOS, a Mac with Xcode. The app uses Expo SDK 58 (React Native 0.88) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc), a native module, so it runs in a development build, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the calls in memory.
3. In another terminal, install the app from the `dating-call-expo` folder, and build and install the development build:

   ```sh
   cd purpleume-examples/dating-call-expo
   npm install
   ```

   Android emulator: forward the emulator's port 3001 to your computer, then build.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npx expo run:android
   ```

   iOS Simulator, on a Mac (the simulator reaches your computer directly):

   ```sh
   npx expo run:ios
   ```

   `expo run` generates the `android` and `ios` folders with `expo prebuild`, builds the app, installs it and starts the dev server. Afterwards, `npm start` is enough as long as you change JavaScript only.

4. Sign in as Alex on one emulator or simulator and as Sam on another (an Android emulator and the iOS Simulator work together). Tap **Video call** on one and **Accept** on the other. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the call without one, with your microphone, and shows the other person.

## How it works

1. **Who is calling.** `POST /api/sign-in` stands in for your sign-in: it seals the user into a session signed by the server, which the app sends as `Authorization: Bearer <session>`. Only two matched users may call each other. The app sends a call's id and nothing else: the server decides who may call whom, the room and the identity.
2. **Ringing.** `POST /api/call` creates a call with its own room. Both apps ask `GET /api/call` once a second while they are open; the person called sees the incoming call, the caller sees it ring. A call nobody answers within 30 seconds is missed, and one where an app stopped asking for 20 seconds is canceled or lost.
3. **Joining.** After **Accept**, both apps ask `POST /api/token`, which answers only for the two people of an accepted call: camera and microphone, `message: false`, moderation on. The app asks for the camera and microphone before the call starts, joins with `Room.connect(token, { getToken })` (the same request on every reconnect), then publishes both.
4. **Ending.** **Hang up** calls `POST /api/call/end` and leaves the room; the other app sees the call ended and says why.
5. **Report.** `POST /api/report` blocks the pair from calling each other for 30 days, ends the call and removes the other person from the room with `ban: true`.
6. **Moderation.** Flagged video is blurred or hidden by purpleUMe, and the call screen says so. With the [webhook](../dating-call-flutter/README.md#webhooks-optional) set up on the server, a `moderation.flagged` event also removes that person and closes the call's room.

The app does not ring when it is closed. To reach someone whose app is closed, send a push notification from your backend when `POST /api/call` creates a call, and open `app/phone.tsx` from it.

## Before you go live

The obligations of the [`dating-call-flutter` example](../dating-call-flutter/README.md#before-you-go-live) apply here too. For the app:

- **The server address.** Deploy the server (the button above), then put its address in a `.env` file next to `app.json` and build again:

  ```sh
  EXPO_PUBLIC_SERVER_URL=https://your-dating-call-server.vercel.app
  ```

  Values that start with `EXPO_PUBLIC_` are compiled into the app and can be read from it. Put the address there, never the API key secret.
- **Your sign-in.** The app keeps the session in memory, so a reload signs you out. With your own accounts, keep the session in [`expo-secure-store`](https://docs.expo.dev/versions/latest/sdk/securestore/).
- **Release builds** need your signing key on Android and your team on iOS; [EAS Build](https://docs.expo.dev/build/introduction/) can manage both. Plain `http://` to `127.0.0.1` works in development builds only.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running, and on Android run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart |
| The other phone shows nothing | Its app must be open and signed in as the other user on the same server |
| Back on the sign-in page after a reload | The session is kept in memory; sign in again |
| `Cannot find native module` or the app opens in Expo Go | Open the development build, not Expo Go. After adding a package with native code, build again with `npx expo run:android` or `run:ios` |
| `Filename longer than 260 characters` when building on Windows | Clone the repository into a short folder such as `C:\src` and build there |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (the session kept at sign-in and sent as a bearer token; call, accept, end, token and report with only the ids; errors with the server's message, and an unreachable server), of which screen a call means, of why a call ended from each side, and of call errors in words. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both. The server's own tests are in [`../dating-call-flutter/server`](../dating-call-flutter/server/).

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
