# Pay-per-minute video readings in Flutter

A readings app for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. A reader marks themselves available in the app. A client chooses the longest the reading may last, puts a hold for that amount on their card with Stripe Checkout in the browser, and the two meet in a one-to-one video call. The server in `server/` counts the seconds the two were in the call together from purpleUMe's `participant.joined` and `participant.left` webhooks, and after the reading charges only the minutes used and releases the rest of the hold. purpleUMe checks both videos, and the SDK blurs or hides what it flags. The API key secret and the Stripe key never reach the app.

The same use case on the web: [Next.js](../fortune-telling).

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fortune-telling-flutter%2Fserver&project-name=fortune-telling-flutter-server&repository-name=fortune-telling-flutter-server&env=PURPLEUME_API_SECRET,CONSULTANT_PASSCODE,STRIPE_SECRET_KEY,PRICE_PER_MINUTE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20reader%2C%20your%20Stripe%20test%20secret%20key%20(sk_test_...)%20and%20the%20price%20of%20a%20minute%20in%20cents&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Ffortune-telling-flutter%23deploy-the-server&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, adds an Upstash Redis database for readings, and asks for four values. After the first deployment, add the two webhooks as described in [Deploy the server](#deploy-the-server). [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/home_page.dart`](lib/home_page.dart) | Two tabs: **Get a reading** (the price, the longest reading, the way to Stripe) and **Reader** (passcode, "Available for new readings", the clients who are waiting) |
| [`lib/reading_page.dart`](lib/reading_page.dart) | One reading: opens Stripe Checkout in the browser, the status and the minutes so far, **Join** and **End the reading** |
| [`lib/call_page.dart`](lib/call_page.dart) | The call: the two videos, the minutes so far, mute, camera off, switch camera, the moderation notices |
| [`lib/reading_rules.dart`](lib/reading_rules.dart) | Money, when Join is allowed, and what the status means for the person reading it |
| [`lib/readings_api.dart`](lib/readings_api.dart) | The server's routes, with the session as `Authorization: Bearer` |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: status, readings, tokens, the reader's routes, the two webhooks, the return page and the cron job |
| [`server/lib/stripe.ts`](server/lib/stripe.ts) | The Checkout Session with the hold, the Stripe webhook, the capture and the release |
| [`server/lib/purpleume-webhook.ts`](server/lib/purpleume-webhook.ts) | purpleUMe's webhook: who joined and left the reading's room, and when |
| [`server/lib/billing.ts`](server/lib/billing.ts) | The rules, without I/O: time together, the minutes, the price, when a reading ends |
| [`server/lib/sweep.ts`](server/lib/sweep.ts) | Ends readings and charges them |
| [`server/lib/memory-store.ts`](server/lib/memory-store.ts), [`server/lib/redis-store.ts`](server/lib/redis-store.ts) | Readings: in memory on your computer, in Redis when it is deployed |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, a purpleUMe account, a Stripe account in test mode, the [Stripe CLI](https://docs.stripe.com/stripe-cli), and a tunnel that gives your computer a public `https://` address for purpleUMe's webhook (for example `cloudflared tunnel --url http://localhost:3001`). For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Set up the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fortune-telling-flutter/server
   npm install
   cp .env.example .env
   ```

   In `.env`, set `PURPLEUME_API_SECRET`, a passcode of at least 12 characters as `CONSULTANT_PASSCODE`, your Stripe test key (`sk_test_...`) as `STRIPE_SECRET_KEY`, and the price of a minute in cents as `PRICE_PER_MINUTE`.
3. Start the tunnel. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<tunnel host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`, and put its signing secret in `.env` as `PURPLEUME_WEBHOOK_SECRET`.
4. In another terminal, forward Stripe's webhooks:

   ```sh
   stripe listen --forward-to localhost:3001/api/webhooks/stripe
   ```

   Put the signing secret it prints in `.env` as `STRIPE_WEBHOOK_SECRET`.
5. Start the server:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
6. In another terminal, start the app from the `fortune-telling-flutter` folder on two emulators or simulators:

   ```sh
   flutter run
   ```

7. On the first, open **Reader**, sign in and turn on **Available for new readings**. Keep the app open: it tells the server every 10 seconds.
8. On the second, type your name, choose up to 10, 20 or 30 minutes and tap **Continue to payment**. Pay with the test card `4242 4242 4242 4242`, any future date and any code, then **Back to the app**.
9. The reader sees the client under the switch and taps **Open**, then **Join**; the client taps **Join**. Use headphones or mute the speakers. When either taps **End the reading**, the server charges the minutes used; look at the PaymentIntent in the Stripe dashboard.

## How it works

1. **The reader.** The reader signs in with the passcode and turns on "Available for new readings". While it is on, the app tells the server every 10 seconds; a client can start a reading only while the reader is available.
2. **The hold.** The client chooses the longest the reading may last (10, 20 or 30 minutes). The server creates a Stripe Checkout Session for those minutes at `PRICE_PER_MINUTE`, with `capture_method: manual`: Stripe authorizes the amount on the card and holds it, without charging it yet. The first reading gives the client a random id sealed into a session signed by the server; the app sends it as `Authorization: Bearer <session>`, and a reading opens only with the session that started it.
3. **Paid for.** The app opens Checkout in the browser with `url_launcher`. Stripe sends the browser to the server's `/return` page, which links back with `fortunetelling://reading/<id>`; that only brings the app forward, and the reading screen asks the server again. The reading can start only when the webhook `payment_intent.amount_capturable_updated` arrives, its signature verified on the raw body, for a PaymentIntent of the reading's id that waits to be captured with the whole amount. `checkout.session.expired` marks a reading that was never paid for. A delivery that arrives twice is applied once.
4. **Tokens.** The server gives a token only for a reading that is paid for and has not ended. The server decides the room (`reading-<id>`, a new one for each reading) and the identity (`reader` or `client`); the app sends neither. A token is valid for five minutes, for joining; the app passes the token request as `getToken`, so the SDK asks for a new one when it reconnects, and an ended reading gets none.
5. **Counting the minutes.** purpleUMe sends `participant.joined` and `participant.left` for every connection, each with the time it happened and the connection's `sid`. The server, after checking the signature on the raw body, keeps for each `sid` when it joined and when it left, and counts the seconds during which a `reader` connection and a `client` connection were both in the room. Deliveries may come twice or out of order; each event sets only fields of its own connection, so the result is the same.
6. **The price.** The first 30 seconds together are free. From then on every started minute counts, never more than the minutes the client chose ([`server/lib/billing.ts`](server/lib/billing.ts), with its tests).
7. **The end.** A reading ends when either side taps **End the reading**, when its minutes are used up, when the room has been empty for two minutes, when nobody joined within an hour, or 30 minutes after the minutes it was bought for. The server then closes the room with `rooms.close`. Nothing after the end counts.
8. **The charge.** Once every connection has left (or a minute after the end), the server captures the minutes times the price, and Stripe releases the rest of the hold. With nothing to charge, it cancels the PaymentIntent. The minutes are fixed the first time, and Stripe's idempotency key makes a retry safe.
9. **When the server does this.** After answering requests (the reading screens ask every five seconds), every 30 seconds in the Node.js server (Docker, Railway), and from `GET /api/cron/sweep`, which [`server/vercel.json`](server/vercel.json) has Vercel Cron call once a day (the Hobby plan's limit). With `CRON_SECRET` set, the endpoint accepts only `Authorization: Bearer <CRON_SECRET>`.
10. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black on the other phone, and the call screen says that a video was hidden. While your account's moderation is paused, it says that video is not being checked.

## Webhooks

The minutes come from purpleUMe's webhook: **without it, nothing is counted and every reading is released without a charge.** The server needs a public `https://` address for it: a tunnel on your computer, or the deployed server. If the endpoint was down during a reading, purpleUMe retries for about a day, and the events are also in `GET /v1/events` for 30 days; a reading is charged at most a minute after it ends, so later events are not counted.

## Deploy the server

1. Press the button above. It asks for `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` (start with the `sk_test_...` key) and `PRICE_PER_MINUTE`.
2. In the purpleUMe dashboard, add a webhook endpoint `https://<your host>/api/webhooks/purpleume` with `participant.joined` and `participant.left`, and add its signing secret as `PURPLEUME_WEBHOOK_SECRET`.
3. In the Stripe dashboard (test mode), add an endpoint `https://<your host>/api/webhooks/stripe` with `payment_intent.amount_capturable_updated` and `checkout.session.expired`. Add its signing secret as `STRIPE_WEBHOOK_SECRET`, and `CRON_SECRET` (16 or more random characters). Deploy again.
4. Build the app with the server's address:

   ```sh
   flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
   ```

On Railway with one instance, readings live in memory and are lost on every deploy unless you set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the reader's passcode with your real sign-in, and give clients an account: here the client's readings live only in the running app, and a restarted app forgets them. For several readers, give each their own identity and list of clients.
- **App store rules.** Apple and Google have rules on which purchases may be paid outside their in-app payments. Live readings with a person are usually allowed to use your own payments; check the current rules for your app.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret.
- **Holds.** A hold on a card lasts about seven days, and some banks show it to the client as a charge until it is released. Say so in the app.
- **Your terms.** Decide your rules for the free first seconds, for a reading the reader ends early, for a connection that fails, and for refunds. Refund from the Stripe dashboard.
- **The minimum charge.** Stripe has a minimum amount per charge (50 cents in USD). Set `PRICE_PER_MINUTE` at or above it.
- **Readings and the law.** Where you offer fortune telling or similar readings for money, consumer-protection rules can apply. Check them for the places you serve.
- **While moderation is paused.** With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the video is held back until moderation resumes, and the reading continues with sound only.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also readings that were paid for.
- **Plain http.** Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only. Remove `NSAllowsLocalNetworking` from `ios/Runner/Info.plist` before you ship.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, deploy the server and build the app with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY`, `Set PRICE_PER_MINUTE` or `Set CONSULTANT_PASSCODE` | Add it to `server/.env` and restart, or to the deployment's environment variables |
| `Add an Upstash Redis database` | On Vercel, readings need Redis: add Upstash under Storage, and deploy again |
| **Continue to payment** is greyed out | The reader is not available. The reader's app must be open with the switch on |
| The reading stays at `Waiting for Stripe to confirm the hold on the card.` | The Stripe webhook did not arrive. Check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed |
| The reading ends with nothing charged | purpleUMe's webhook did not arrive. Check the tunnel, the endpoint's address and `PURPLEUME_WEBHOOK_SECRET` |
| **Back to the app** does nothing | Switch back to the app by hand; the reading screen asks the server again when it comes forward |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the app's rules (money, when Join is allowed, the status texts) and requests, and of the server: the minutes from participant events (twice, out of order, a reconnect, the free first seconds, the limit), when a reading ends, the charge and the release, both webhooks' signatures on the raw body, tokens only for a reading that is paid for and has not ended, sessions of another client refused. No request goes to purpleUMe or Stripe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/).
