# Random video chat in Flutter

A random video chat for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. After accepting the rules, a visitor taps **Start** and is paired with the next stranger who is waiting; **Next** ends the call and looks for someone else, **Report** removes the other person and keeps them out of matching for a day. Video is moderated. The server in `server/` keeps the queue, signs the connection tokens and receives the moderation webhook; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../random-chat), [Express](../random-chat-express), [React Native](../random-chat-react-native), [Laravel](../random-chat-laravel).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-chat-flutter%2Fserver&project-name=random-chat-flutter-server&repository-name=random-chat-flutter-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the queue. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the queue in memory.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | The rules, looking for someone, the call with Next, Report and Stop |
| [`lib/chat_api.dart`](lib/chat_api.dart) | The server's routes: a visitor key, match, token, leave, report |
| [`lib/words.dart`](lib/words.dart) | What to say when the other person leaves, when the call ends, and when moderation hides a video |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes, the identity from the visitor key, the token, the report and the webhook |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | The queue, the matches, the bans and the rate limits, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the queue in memory. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
3. In another terminal, start the app from the `random-chat-flutter` folder:

   ```sh
   flutter run
   ```

4. Accept the rules and tap **Start** on two emulators or simulators. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the app stays in the call without one, with your microphone, and shows the other person.

## How it works

1. **Visitors without accounts.** `POST /api/visitor` gives the app a random key, which it keeps for the session and sends as `Authorization: Bearer <key>`. The identity in the room is an HMAC of the key, so the other person never sees the key itself.
2. **Matching.** `POST /api/match` pairs the visitor with someone who is waiting, or keeps them waiting; the app asks again every second. A match is a new room `random-<uuid>` and a token for it, signed with `AccessToken.mint`: camera and microphone, `message: false`, `moderation: true`, valid for ten minutes. A visitor who was reported or flagged in the last 24 hours gets `banned`.
3. **The call.** The app asks for the camera and microphone permissions, `Room.connect` joins with `getToken` set to `POST /api/token`, then the app publishes both. When the other person leaves, the app says so and looks for the next one.
4. **Report.** `POST /api/report` bans the other person from matching for a day, by identity and by address, and removes them from the room with `ban: true` so their token cannot bring them back.
5. **Moderation.** Flagged video is blurred or hidden by purpleUMe and the tile says so. With the webhook set up, a `moderation.flagged` event also removes and bans that person the same way as a report.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the server (the button above, or Railway), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the server's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The server checks the signature on the raw body with `verifyWebhookRequest` before it reads the event.

## Before you go live

- **Age and rules.** Random video chat with strangers needs an age check and rules that fit where you operate. The checkbox in this app is a placeholder for both.
- **The server's address.** Deploy `server/`, then build the app with its address:

  ```sh
  flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
  ```

  Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Moderation fail mode.** Choose in the dashboard what happens to video while moderation cannot check it.
- **Spending limit.** Set a spending limit in the dashboard. Visitors need no account, so anyone with the app can use minutes; the server limits requests per visitor and per address.
- **Release builds** need your signing key on Android and your team on iOS. The package and the native SDKs it wraps carry their own WebRTC library: do not add `flutter_webrtc` to the same app.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, the server must be deployed and the app built with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage; a queue in memory would pair almost nobody there |
| Nobody is found | A second visitor must tap **Start** on the same server |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the app's requests and words, and of the server: matching, leaving, reports and bans, the rate limits, the token's room, identity and grants, and the webhook's signature check. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
