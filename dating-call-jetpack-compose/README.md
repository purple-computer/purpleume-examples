# Dating app video call in Jetpack Compose

A one-to-one video call between two matched people, for Android in Kotlin with Jetpack Compose and the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/). One taps **Video call**; the other's phone shows the incoming call with **Accept** and **Decline** while the app is open; both join a room that only the two of them can enter. **Report** ends the call, removes the other person and keeps them from calling again. Video is moderated. The server in `server/` keeps the calls, signs the connection tokens and receives the moderation webhook; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../dating-call), [Flutter](../dating-call-flutter), [Nuxt](../dating-call-nuxt), [Laravel](../dating-call-laravel). The Compose basics are in [`jetpack-compose`](../jetpack-compose).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=dating-call-jetpack-compose%2Fserver&project-name=dating-call-compose-server&repository-name=dating-call-compose-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the calls. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the calls in memory.

| File | What it does |
| --- | --- |
| [`app/src/main/kotlin/com/example/datingcall/PhoneViewModel.kt`](app/src/main/kotlin/com/example/datingcall/PhoneViewModel.kt) | Sign-in, the latest call from the server, ringing, and the room of an answered call |
| [`app/src/main/kotlin/com/example/datingcall/MainActivity.kt`](app/src/main/kotlin/com/example/datingcall/MainActivity.kt) | Sign in as Alex or Sam, the matches, the incoming and outgoing call, the poll while the app is on screen |
| [`app/src/main/kotlin/com/example/datingcall/CallScreen.kt`](app/src/main/kotlin/com/example/datingcall/CallScreen.kt) | The other person large and you small, Mute, Video off, Report and End |
| [`app/src/main/kotlin/com/example/datingcall/Screens.kt`](app/src/main/kotlin/com/example/datingcall/Screens.kt) | Which screen the call's state means, and what to say when it ends |
| [`app/src/main/kotlin/com/example/datingcall/DatingServer.kt`](app/src/main/kotlin/com/example/datingcall/DatingServer.kt) | The server's routes: sign in, call, accept, end, token, report |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes, the token for one call, the report and the webhook |
| [`server/lib/users.ts`](server/lib/users.ts) | Two users and who is matched with whom: a stand-in for your accounts and matches |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | Calls, blocks and webhook deliveries, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or JDK 17 or later and the Android SDK) with an emulator running Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the calls in memory. The emulator reaches it as `10.0.2.2:3001`, which is what the app uses unless you say otherwise.
3. Open the `dating-call-jetpack-compose` folder in Android Studio and run the `app` configuration, or `./gradlew installDebug`.
4. Sign in as Alex on one emulator or phone and as Sam on another. Tap **Video call** on one and **Accept** on the other. Use headphones or mute the speakers.

On a phone connected with USB: `adb reverse tcp:3001 tcp:3001`, then `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.

## How it works

1. **Who is calling.** `POST /api/sign-in` stands in for your sign-in: it seals the user into a session signed by the server, which the app keeps in the `ViewModel` and sends as `Authorization: Bearer <session>`. Only two matched users may call each other ([`server/lib/users.ts`](server/lib/users.ts)).
2. **Ringing.** `POST /api/call` creates a call with its own room `call-<uuid>`. While the app is on screen, a `LaunchedEffect` with `repeatOnLifecycle(STARTED)` asks `GET /api/call` once a second; the person called sees the incoming call, the caller sees it ring. A call nobody answers within 30 seconds is missed, and one where an app stopped asking for 20 seconds is canceled or lost.
3. **Joining.** When the call turns `active`, `PhoneViewModel` asks `POST /api/token`, which answers only for the two people of an accepted call: a token for that room with `AccessToken.mint`, camera and microphone, `message: false`, `moderation: true`, valid for ten minutes. The app asked for the camera and microphone permissions before **Video call** and **Accept**; `Room.connect` joins with the same request as `getToken`, then publishes both.
4. **Ending.** **End** calls `POST /api/call/end`; the next poll on both sides sees the call ended, the app leaves the room and says why.
5. **Report.** `POST /api/report` blocks the pair from calling each other for 30 days, ends the call and removes the other person from the room with `ban: true`.
6. **Moderation.** Flagged video is blurred or hidden by the SDK and the tile says so. With the webhook set up, a `moderation.flagged` event also removes that person and closes the call's room.

The app does not ring when it is closed. To reach someone whose app is closed, send a push notification (FCM) from your backend when `POST /api/call` creates a call, and open the incoming call screen from it with a full-screen intent.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the server (the button above, or Railway), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the server's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The server checks the signature on the raw body with `verifyWebhookRequest` and handles each delivery once.

## Before you go live

- **Your sign-in and matches.** Replace the two users with your accounts and your matches table. Keep the rule that the server decides who may call whom, the room and the identity.
- **The server's address.** Deploy `server/`, then build the app with its address: `serverUrl=https://your-server.example.com` in `local.properties`, or `-PserverUrl=...`. Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Moderation fail mode.** Choose in the dashboard what happens to video while moderation cannot check it.
- **Spending limit.** Set a spending limit in the dashboard.
- **Release builds** need your signing key. The WebRTC library adds about 10 to 12 MB per ABI: ship an app bundle.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, the server must be deployed (or reached through `adb reverse`) and the app built with `-PserverUrl=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage; calls kept in memory would not reach the other person there |
| The other phone shows nothing | Its app must be open and signed in as the other user on the same server |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Gradle cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `settings.gradle.kts` |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM unit tests of the app's requests and screens, and the server's tests: calling, accepting, declining, missed and lost calls, tokens only for the two people of an accepted call, reports and blocks, and the webhook's signature check. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
