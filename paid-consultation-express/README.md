# Paid video consultations with Express

A consultant publishes time slots, a client books one and pays with Stripe Checkout, and the two meet in a one-to-one video call that opens a few minutes before the slot and closes when it ends. purpleUMe checks both videos and blurs or hides what it flags. This is the [paid-consultation](../paid-consultation) example on one Express server: routes in `app.mjs`, plain HTML pages and module scripts, no build step.

Payments use Stripe Checkout in test mode only. Real payments have not been tested; test thoroughly before using it in production.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: slots, `POST /api/bookings`, the booking's status and token, the consultant's sign-in and slots, `POST /webhooks/stripe`, the pages, `GET /healthz`, and closing ended rooms |
| [`bookings.mjs`](bookings.mjs) | Slots and bookings in memory, and the rules: holding a slot, the token's time window and lifetime |
| [`stripe.mjs`](stripe.mjs) | Stripe Checkout and the Stripe webhook: the only place where a booking becomes paid |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/`](public) | The client's page (`/`), the consultant's page (`/consultant`), and the booking page for both sides with the call, using `@purpleume/rtc` |
| [`test/`](test) | Tests of the routes, the webhook (signed with Stripe's test helper) and the rules, with Stripe and purpleUMe replaced by fakes |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, a Stripe account and the [Stripe CLI](https://docs.stripe.com/stripe-cli). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-consultation-express
   npm install
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `CONSULTANT_PASSCODE`.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to 127.0.0.1:3000/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Start the server:

   ```sh
   npm run dev
   ```

7. Open http://localhost:3000/consultant, sign in with the passcode, and publish a slot that starts in a few minutes.
8. Open http://localhost:3000 in a private window, book the slot, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the booking page, which says "Paid" as soon as the webhook arrives (`stripe listen` shows it).
9. From five minutes before the start, press **Join the consultation** on the booking page and on the consultant's page (**Open** next to the booking). At the end of the slot the call ends for both.

Use headphones or mute the speakers, or the windows will feed back. Slots and bookings are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `paid-consultation-express/render.yaml`. Render asks for the secrets, builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`. Then add the Stripe webhook (below).

### On Railway

Create a service from this repository with the root directory `paid-consultation-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` and `TRUST_PROXY=1` in the service's variables, keep one replica, and give it a public domain. Then add the Stripe webhook.

### The Stripe webhook when deployed

In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`. Put its signing secret (`whsec_...`) in `STRIPE_WEBHOOK_SECRET` and restart. Until then, clients can pay but their bookings stay "Waiting for Stripe".

## How it works

1. **Slots.** The consultant signs in with the passcode (a mock sign-in: a cookie signed with the passcode) and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap.
2. **Booking.** `POST /api/bookings` holds the slot for the client and creates a Stripe Checkout Session with the booking id in its metadata. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. The client gets a random id in a cookie; the booking page opens only in that browser.
3. **Payment.** Stripe sends the client back to the booking page, but that only shows the status: anyone could open that address. The booking becomes paid only when `checkout.session.completed` arrives with `payment_status: paid`, for the Checkout Session the server created for that booking. The webhook route is mounted with `express.raw()` before `express.json()`, because the signature covers the exact bytes; `Stripe.webhooks.constructEvent` checks it. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once (the event id is remembered for a week).
4. **Tokens.** `POST /api/bookings/:id/token` gives a token only for a paid booking, and only from five minutes before the start until the end. The server decides the room (`consultation-<uuid>`, a new one for each booking) and the identity (`consultant` or `client`); the browser sends neither. `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl, grants, moderation: true })` with a ttl of ten minutes, never past the end of the slot, so nobody can come back after the end with an old token. The page passes the same route as `getToken`, so a reconnect is checked again.
5. **The call.** `public/booking.js` imports `/rtc.js`, which Express serves from `node_modules/@purpleume/rtc/dist/index.js` (one ES module, no bundler), calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and shows the other person on `trackSubscribed`. It shows "Reconnecting..." while the SDK reconnects.
6. **The end.** At the end of the slot each page leaves the call by itself. The server, which runs all the time, closes the rooms of ended consultations every 30 seconds with `rooms.close` from `@purpleume/server`, which disconnects whoever is still in it.
7. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** `express-rate-limit` allows 120 requests a minute per IP address on `/api`, 10 bookings and 10 passcode tries per IP address in 10 minutes, and 30 token requests a minute.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **One process.** Slots, bookings, Stripe event ids and the timer that closes rooms live in one Node process, and the data is lost on restart. Keep bookings in your own database, and run a single instance or move the timer to one worker.
- **Sign-in.** Replace the consultant's passcode with your real sign-in. Give clients an account, or e-mail them a link to their booking: here a booking opens only in the browser it was made in.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refunds and no-shows.** Decide your rules for cancellations, refunds and people who do not come, and write them in your terms. This example has no cancellation or refund flow; refund from the Stripe dashboard. If the log ever shows `paid_for_taken_slot`, refund that payment.
- **Time zones.** Times are stored in UTC and shown in each visitor's own time zone. Say so on your pages, and send confirmations with the time zone written out.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid consultation continues with sound only. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also consultations that were paid for: set it high enough for your booked hours.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then the rate limits count real addresses, the cookies are marked `Secure`, and Stripe returns clients to `https://`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY` or `Set CONSULTANT_PASSCODE` | Add it to `.env` (or the service's variables) and restart |
| The booking stays "Waiting for Stripe to confirm the payment" | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the server changed the body |
| `This booking does not exist, or it was made in another browser` | Open the booking page in the browser you booked in. Bookings are also gone after a restart |
| Join is greyed out | It opens five minutes before the start. Check the computer's clock and time zone |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with made-up secrets: the consultant's sign-in and slots, holding a slot and the Checkout Session it creates, payment only from a verified webhook (signed with Stripe's test helper), repeated and expired deliveries, the token's room, identity, grants, time window and lifetime, who may get a token, and closing ended rooms. Stripe and purpleUMe are replaced by fakes; no request leaves your computer.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [Stripe Checkout](https://docs.stripe.com/payments/checkout), [Stripe webhooks](https://docs.stripe.com/webhooks).
