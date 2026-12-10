# Paid video consultations in Flutter

A consultation app for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. A consultant publishes time slots, a client books one in the app and pays with Stripe Checkout in the browser, and the two meet in a one-to-one video call that opens five minutes before the slot and closes when it ends. purpleUMe checks both videos, and the SDK blurs or hides what it flags. The server in `server/` holds the slots and bookings, talks to Stripe, and is the only place that gives tokens; the API key secret and the Stripe key never reach the app.

The same use case on the web: [Next.js](../paid-consultation).

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=paid-consultation-flutter%2Fserver&project-name=paid-consultation-flutter-server&repository-name=paid-consultation-flutter-server&env=PURPLEUME_API_SECRET,CONSULTANT_PASSCODE,STRIPE_SECRET_KEY&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20consultant%2C%20and%20your%20Stripe%20test%20secret%20key%20(sk_test_...)&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fpaid-consultation-flutter%23deploy-the-server&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, adds an Upstash Redis database for slots and bookings, and asks for three values. After the first deployment, add the Stripe webhook as described in [Deploy the server](#deploy-the-server). [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/home_page.dart`](lib/home_page.dart) | Two tabs: **Book** (free slots, your name, your bookings) and **Consultant** (passcode, publishing slots, the bookings) |
| [`lib/booking_page.dart`](lib/booking_page.dart) | One booking: opens Stripe Checkout in the browser, shows the status from the server, a countdown, and **Join** when the call is open |
| [`lib/call_page.dart`](lib/call_page.dart) | The call: the two videos, mute, camera off, switch camera, the moderation notices, and leaving at the end of the slot |
| [`lib/booking_rules.dart`](lib/booking_rules.dart) | When Join opens, the countdown, prices and times |
| [`lib/consult_api.dart`](lib/consult_api.dart) | The server's routes, with the session as `Authorization: Bearer` |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: slots, bookings, tokens, the Stripe webhook, the return page and the cron job |
| [`server/lib/stripe.ts`](server/lib/stripe.ts) | The Checkout Session and the webhook: the only place where a booking becomes paid |
| [`server/lib/rules.ts`](server/lib/rules.ts) | Slots, holds and tokens: only for a paid booking, only during its time |
| [`server/lib/close-rooms.ts`](server/lib/close-rooms.ts) | Closes the room when the slot ends |
| [`server/lib/memory-store.ts`](server/lib/memory-store.ts), [`server/lib/redis-store.ts`](server/lib/redis-store.ts) | Slots and bookings: in memory on your computer, in Redis when it is deployed |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, a purpleUMe account, a Stripe account in test mode and the [Stripe CLI](https://docs.stripe.com/stripe-cli). For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Set up the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-consultation-flutter/server
   npm install
   cp .env.example .env
   ```

   In `.env`, set `PURPLEUME_API_SECRET`, a passcode of at least 12 characters as `CONSULTANT_PASSCODE`, and your Stripe test key (`sk_test_...`) as `STRIPE_SECRET_KEY`.
3. In a second terminal, forward Stripe's webhooks to the server:

   ```sh
   stripe listen --forward-to localhost:3001/api/webhooks/stripe
   ```

   Put the signing secret it prints (`whsec_...`) in `.env` as `STRIPE_WEBHOOK_SECRET`.
4. Start the server:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
5. In another terminal, start the app from the `paid-consultation-flutter` folder on two emulators or simulators:

   ```sh
   flutter run
   ```

6. On the first, open **Consultant**, sign in, and publish a slot that starts in a few minutes.
7. On the second, type your name on **Book** and tap **Book** on the slot. Stripe Checkout opens in the browser; pay with the test card `4242 4242 4242 4242`, any future date and any code. Stripe's return page offers **Back to the app**; the booking turns paid when the webhook arrives.
8. From five minutes before the start, both tap **Join** (the consultant from **Open** on the booking). Use headphones or mute the speakers.

## How it works

1. **Slots.** The consultant signs in with the passcode and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap.
2. **Booking.** When a client books, the server holds the slot for them and creates a Stripe Checkout Session with the booking id in its metadata. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. The first booking gives the client a random id sealed into a session signed by the server; the app sends it as `Authorization: Bearer <session>`, and a booking opens only with the session that made it.
3. **Payment.** The app opens Checkout in the browser with `url_launcher`. Stripe sends the browser to the server's `/return` page, which links back to the app with `paidconsultation://booking/<id>`; that only brings the app forward, and the booking screen asks the server again. The booking becomes paid only when the webhook `checkout.session.completed` arrives with `payment_status: paid`, its signature verified on the raw body, for the Checkout Session the server created for that booking. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once.
4. **Tokens.** The server gives a token only for a paid booking, and only from five minutes before the start until the end. The server decides the room (a new one for each booking) and the identity (`consultant` or `client`); the app sends neither. A token is valid for ten minutes, never past the end of the slot. The app passes the token request as `getToken`, so the SDK asks for a new one when it reconnects.
5. **The end.** At the end of the slot each app leaves the call by itself, and the server closes the room with `rooms.close`, which disconnects whoever is still in it. The server does this after answering requests (the booking screens ask every five seconds) and from `GET /api/cron/close-rooms`: [`server/vercel.json`](server/vercel.json) has Vercel Cron call it once a day, which the Hobby plan allows; the Node.js server also runs it every minute by itself. With `CRON_SECRET` set, the endpoint accepts only `Authorization: Bearer <CRON_SECRET>`.
6. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black on the other phone, and the call screen says that a video was hidden. While your account's moderation is paused, the screen says that video is not being checked.
7. **Limits.** Every route counts requests per client and per IP address. The consultant's sign-in allows 10 tries per IP address in 10 minutes.

## Deploy the server

1. Press the button above. It asks for `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE` and `STRIPE_SECRET_KEY` (start with the `sk_test_...` key).
2. In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`.
3. Add the endpoint's signing secret (`whsec_...`) to the project's environment variables as `STRIPE_WEBHOOK_SECRET`. Add `CRON_SECRET` too (16 or more random characters). Deploy again.
4. Build the app with the server's address:

   ```sh
   flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
   ```

Until the webhook is set up, clients can pay but their bookings stay at `Waiting for Stripe to confirm the payment.`

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the consultant's passcode with your real sign-in, and give clients an account: here the client's bookings live only in the running app, and a restarted app forgets them.
- **App store rules.** Apple and Google have rules on which purchases may be paid outside their in-app payments. Live consultations with a person are usually allowed to use your own payments; check the current rules for your app.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refunds and no-shows.** Decide your rules for cancellations, refunds and people who do not come, and write them in your terms. Refund from the Stripe dashboard. If the log ever shows `paid_for_taken_slot`, refund that payment.
- **Time zones.** Times are stored in UTC and shown in the phone's time zone.
- **Closing rooms on time.** On Vercel's Hobby plan the cron job runs once a day. If you need rooms closed on time even when nobody has the app open, use a schedule of a few minutes on the Pro plan, or Railway, where the server closes them every minute.
- **While moderation is paused.** With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the video is held back until moderation resumes, and the consultation continues with sound only.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also consultations that were paid for: set it high enough for your booked hours.
- **Plain http.** Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only. Remove `NSAllowsLocalNetworking` from `ios/Runner/Info.plist` before you ship.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, deploy the server and build the app with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY` or `Set CONSULTANT_PASSCODE` | Add it to `server/.env` and restart, or to the deployment's environment variables |
| `Add an Upstash Redis database` | On Vercel, slots and bookings need Redis: add Upstash under Storage, and deploy again |
| The booking stays at `Waiting for Stripe to confirm the payment.` | The webhook did not arrive. Check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed; when deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint |
| **Back to the app** does nothing | The app must be installed on the same phone as the browser. Switch back to the app by hand; the booking screen asks the server again when it comes forward |
| Join is greyed out | It opens five minutes before the start. Check the phone's clock |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the booking rules (when Join opens, the countdown, prices) and of the app's requests, and of the server: slots that overlap, holds, the Stripe webhook (signature on the raw body, the wrong Checkout Session, a delivery applied once, expiry), tokens only for a paid booking and only during its time, never past the end, sessions of another client refused, and rooms closed at the end. No request goes to purpleUMe or Stripe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [moderation](https://purpleume.com/docs/moderation/).
