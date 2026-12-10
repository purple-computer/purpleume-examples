# React Native: dating app video calls on Android and iOS

A one-to-one video call between two matched people, for Android and iOS with [`@purpleume/react-native`](https://purpleume.com/docs/react-native-sdk/). One taps **Video call**; the other's phone shows the app's own ringing screen with **Accept** and **Decline** and vibrates; both join a room that only the two of them can enter. **Report** ends the call, removes the other person and keeps them from calling again. Video is moderated. The server in `server/` keeps the calls, signs the connection tokens and receives the moderation webhook; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../dating-call), [Flutter](../dating-call-flutter), [Jetpack Compose](../dating-call-jetpack-compose). The server here is the one of the Flutter version, so the Flutter app and this app can call each other on the same server.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=dating-call-react-native%2Fserver&project-name=dating-call-react-native-server&repository-name=dating-call-react-native-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the calls. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the calls in memory.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Sign in as Alex or Sam, the matches, calling, and the ringing screen |
| [`src/CallScreen.tsx`](src/CallScreen.tsx) | Joins the call's room, the other person large and you small, mute, camera, hang up, report |
| [`src/screens.ts`](src/screens.ts) | Which screen the call's state means, and what to say when it ends |
| [`src/api.ts`](src/api.ts) | The server's routes: sign in, call, accept, end, token, report |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone, network and vibration permissions |
| [`ios/DatingCall/Info.plist`](ios/DatingCall/Info.plist) | Why the app uses the camera and the microphone |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes, the token for one call, the report and the webhook |
| [`server/lib/users.ts`](server/lib/users.ts) | Two users and who is matched with whom: a stand-in for your accounts and matches |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | Calls, blocks and webhook deliveries, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the calls in memory.

3. In another terminal, install the app from the `dating-call-react-native` folder:

   ```sh
   cd purpleume-examples/dating-call-react-native
   npm install
   ```

   Android emulator: forward the emulator's port 3001 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3001 tcp:3001
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches your computer directly.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. Sign in as Alex on one emulator or simulator and as Sam on another. Tap **Video call** on one and **Accept** on the other. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the call without one, with your microphone, and shows the other person.

## How it works

1. **Who is calling.** `POST /api/sign-in` stands in for your sign-in: it seals the user into a session signed by the server, which the app keeps in memory and sends as `Authorization: Bearer <session>`. Only two matched users may call each other ([`server/lib/users.ts`](server/lib/users.ts)).
2. **Ringing.** `POST /api/call` creates a call with its own room `call-<uuid>`. Both apps ask `GET /api/call` once a second while they are open; the person called sees the ringing screen and the phone vibrates, the caller sees it ring. A call nobody answers within 30 seconds is missed, and one where an app stopped asking for 20 seconds is canceled or lost.
3. **Joining.** The app asks for the camera and microphone permissions before it calls or accepts. After **Accept**, both apps show the call screen, which asks `POST /api/token`. The server answers only for the two people of an accepted call: a token for that room with `AccessToken.mint`, camera and microphone, `message: false`, `moderation: true`, valid for ten minutes. `Room.connect(token, { getToken })` joins with the same request as `getToken`, then the app publishes the camera and the microphone and shows the other person with `<VideoView>`.
4. **Ending.** **Hang up** calls `POST /api/call/end`; the call screen is unmounted and leaves the room. The other app sees the call ended on its next question and says why.
5. **Report.** After a confirmation, `POST /api/report` blocks the pair from calling each other for 30 days, ends the call and removes the other person from the room with `ban: true`.
6. **Moderation.** A flagged video is covered in its `VideoView` (React Native cannot blur a view, so the cover is opaque), and the call screen says it was hidden by moderation. With the webhook set up, a `moderation.flagged` event also removes that person and closes the call's room.

The app rings only while it is open. To reach someone whose app is closed, send a push notification (FCM, APNs) from your backend when `POST /api/call` creates a call, with the call's id and nothing else, and open the ringing screen from it. The app then asks `GET /api/call` as it does here: the caller may have hung up while the push was on its way.

## Webhooks (optional)

Without them, flagged video is still covered, and people can still report each other.

1. Deploy the server (the button above, or Railway), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the server's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The server checks the signature on the raw body with `verifyWebhookRequest` and handles each delivery once.

## Before you go live

- **Your sign-in and matches.** Replace the two users with your accounts and your matches table. Keep the rule that the server decides who may call whom, the room and the identity.
- **The server's address.** Deploy `server/` and set `SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and iOS through `NSAllowsLocalNetworking` in `Info.plist`.
- **Push for incoming calls.** Add a push notification when a call is created, as described above. Put no token in it: the app asks the server for one after Accept, so a canceled call or an unmatched pair gets none.
- **Moderation fail mode.** Choose in the dashboard what happens to video while moderation cannot check it.
- **Spending limit.** Set a spending limit in the dashboard.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://127.0.0.1:3001` on Android | Run `adb reverse tcp:3001 tcp:3001` again; it is lost when the emulator restarts. On a phone, the server must be deployed and `SERVER` set to its address |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage; calls kept in memory would not reach the other person there |
| The other phone does not ring | Its app must be open and signed in as the other user on the same server |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the app's requests (the session as a bearer token, only the call's id sent) and of its screens (which screen a call's state means, and what the app says when a call ends), and of the server: calling, accepting, declining, missed and lost calls, tokens only for the two people of an accepted call, reports and blocks, and the webhook's signature check. No request goes to purpleUMe. `npm run typecheck` checks the app and the tests; [`ci.sh`](ci.sh) runs all of it with the server's type check and build.

More: [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
