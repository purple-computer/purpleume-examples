# Random video chat in Jetpack Compose

A random video chat for Android, written in Kotlin with Jetpack Compose and the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/). After accepting the rules, a visitor taps **Start** and is paired with the next stranger who is waiting. The two see each other and can type to each other; **Next** ends the call and looks for someone else, **Report** removes the other person and keeps them out of matching for a day. Video is moderated. The server in `server/` keeps the queue, signs the connection tokens and receives the moderation webhook; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../random-chat), [Flutter](../random-chat-flutter), [React Native](../random-chat-react-native), [Laravel](../random-chat-laravel). The Compose basics are in [`jetpack-compose`](../jetpack-compose).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-chat-jetpack-compose%2Fserver&project-name=random-chat-compose-server&repository-name=random-chat-compose-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the queue. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the queue in memory.

| File | What it does |
| --- | --- |
| [`app/src/main/kotlin/com/example/randomchat/ChatViewModel.kt`](app/src/main/kotlin/com/example/randomchat/ChatViewModel.kt) | Looking for someone, joining the room of the match, Next, Report, Stop, and the text chat |
| [`app/src/main/kotlin/com/example/randomchat/MainActivity.kt`](app/src/main/kotlin/com/example/randomchat/MainActivity.kt) | The rules, then the chat screen; the camera and microphone permissions |
| [`app/src/main/kotlin/com/example/randomchat/ChatScreen.kt`](app/src/main/kotlin/com/example/randomchat/ChatScreen.kt) | The other person large, you in a corner, the moderation notices, the chat and the buttons |
| [`app/src/main/kotlin/com/example/randomchat/ChatServer.kt`](app/src/main/kotlin/com/example/randomchat/ChatServer.kt) | The server's routes: a visitor key, match, token, leave, report |
| [`app/src/main/kotlin/com/example/randomchat/Words.kt`](app/src/main/kotlin/com/example/randomchat/Words.kt) | What to say when the other person leaves, when the call ends, and when moderation hides a video |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes, the identity from the visitor key, the token, the report and the webhook |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | The queue, the matches, the bans and the rate limits, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or JDK 17 or later and the Android SDK) with an emulator running Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the queue in memory. The emulator reaches it as `10.0.2.2:3001`, which is what the app uses unless you say otherwise.
3. Open the `random-chat-jetpack-compose` folder in Android Studio and run the `app` configuration, or `./gradlew installDebug`.
4. Accept the rules and tap **Start** on two emulators or phones. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. On a phone connected with USB: `adb reverse tcp:3001 tcp:3001`, then `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.

## How it works

1. **Visitors without accounts.** `POST /api/visitor` gives the app a random key, which it keeps for the session and sends as `Authorization: Bearer <key>`. The identity in the room is an HMAC of the key, so the other person never sees the key itself.
2. **Matching.** `ChatViewModel` asks `POST /api/match` once a second from `viewModelScope`; the server pairs the visitor with someone who is waiting. A match is a new room `random-<uuid>` and a token for it, signed with `AccessToken.mint`: camera and microphone, `message: true`, `moderation: true`, valid for ten minutes. A visitor who was reported or flagged in the last 24 hours gets `banned`.
3. **The call.** `Room.connect(context, token, ConnectOptions(getToken = ..., messages = true))` joins, with `getToken` set to `POST /api/token`, then the app publishes the camera and the microphone. If nobody arrives within 15 seconds, or the other person leaves, the app looks for the next one.
4. **The chat.** Lines go out with `room.sendMessage(text, topic = "chat")` and come in through `room.messages`. Messages are not stored: they reach the other person only while both are in the room. The box is enabled while `room.messagesState` is `OPEN`.
5. **Report.** `POST /api/report` bans the other person from matching for a day, by identity and by address, and removes them from the room with `ban: true` so their token cannot bring them back.
6. **Moderation.** Flagged video is blurred or hidden by the SDK (on Android 12 and later a `TextureViewRenderer` blurs; elsewhere it shows black) and the tile says so. With the webhook set up, a `moderation.flagged` event also removes and bans that person the same way as a report.

The search and the call live in the `ViewModel`, so rotating the phone keeps both. Each video is the SDK's `TextureViewRenderer` in `AndroidView`, detached and released in `onRelease`.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the server (the button above, or Railway), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the server's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The server checks the signature on the raw body with `verifyWebhookRequest` before it reads the event.

## Before you go live

- **Age and rules.** Random video chat with strangers needs an age check and rules that fit where you operate. The checkbox in this app is a placeholder for both.
- **The server's address.** Deploy `server/`, then build the app with its address: `serverUrl=https://your-server.example.com` in `local.properties`, or `-PserverUrl=...`. Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Moderation fail mode.** Choose in the dashboard what happens to video while moderation cannot check it. The chat is not moderated: keep Report, and add your own filter if you need one.
- **Spending limit.** Set a spending limit in the dashboard. Visitors need no account, so anyone with the app can use minutes; the server limits requests per visitor and per address.
- **Release builds** need your signing key. The WebRTC library adds about 10 to 12 MB per ABI: ship an app bundle.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, the server must be deployed (or reached through `adb reverse`) and the app built with `-PserverUrl=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage; a queue in memory would pair almost nobody there |
| Nobody is found | A second visitor must tap **Start** on the same server |
| `Allow the camera and the microphone to meet someone.` | Allow them for the app in the system settings |
| The chat box stays disabled | It opens once the other person is in the room and messages are connected; check that the token has `message: true` |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM unit tests of the app's requests and words, and the server's tests: matching, leaving, reports and bans, the rate limits, the token's room, identity and grants, and the webhook's signature check. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
