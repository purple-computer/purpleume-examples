# Paid video consultations in Rails

The [paid-consultation](../paid-consultation/) example written as a Ruby on Rails application. A consultant publishes time slots, a client books one and pays with Stripe Checkout, and the two meet in a one-to-one video call that opens a few minutes before the slot and closes when it ends. purpleUMe checks both videos and blurs or hides what it flags. Ruby has no purpleUMe SDK: a model signs the tokens with Ruby's `openssl` and closes rooms through the REST API with `Net::HTTP`. [stripe-ruby](https://github.com/stripe/stripe-ruby) talks to Stripe, a thread of the web server closes the rooms of ended consultations, and the pages join with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), pinned by importmap.

Payments use Stripe Checkout in test mode only. Real payments have not been tested; test thoroughly before using it in production.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The pages, `GET /healthz`, the consultant's and the client's routes under `/api`, and the Stripe webhook |
| [`app/models/booking_store.rb`](app/models/booking_store.rb), [`app/models/rules.rb`](app/models/rules.rb) | Slots and bookings in `Rails.cache` (Redis), changed under one lock, and the rules: holding a slot, the token's time window and lifetime |
| [`app/models/payments.rb`](app/models/payments.rb) | Stripe Checkout and the Stripe webhook: the only place where a booking becomes paid |
| [`app/models/booking_token.rb`](app/models/booking_token.rb), [`lib/purpleume/token.rb`](lib/purpleume/token.rb) | Tokens for a paid booking's room, signed with Ed25519 from the API key secret |
| [`app/models/room_closer.rb`](app/models/room_closer.rb), [`config/initializers/room_closer.rb`](config/initializers/room_closer.rb), [`lib/tasks/consultations.rake`](lib/tasks/consultations.rake) | Closing the rooms of ended consultations, every 30 seconds in the web server, or by hand with `bin/rails consultations:close_ended` |
| [`app/controllers/api/`](app/controllers/api) | The consultant's sign-in and slots, booking, the booking's status and token, the Stripe webhook |
| [`app/views/pages/`](app/views/pages), [`app/javascript/`](app/javascript) | The client's page (`/`), the consultant's page (`/consultant`), and the booking page with the call for both sides |
| [`test/`](test) | Tests of the token (against the SDKs' test vectors), the sign-in and slots, booking and Checkout, the webhook, the tokens and closing rooms, with Stripe and purpleUMe replaced by stand-ins |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with Puma, and the settings for Render (with Redis) and Railway |

## Run it

You need a purpleUMe account, a Stripe account, the [Stripe CLI](https://docs.stripe.com/stripe-cli), and Ruby 3.3 or later with Bundler. Redis is optional on your computer. Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-consultation-rails
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `CONSULTANT_PASSCODE`.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to 127.0.0.1:3000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Install the gems and start the server:

   ```sh
   bundle install
   bin/rails server
   ```

7. Open http://localhost:3000/consultant, sign in with the passcode, and publish a slot that starts in a few minutes.
8. Open http://localhost:3000 in a private window, book the slot, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the booking page, which says "Paid" as soon as the webhook arrives (`stripe listen` shows it).
9. From five minutes before the start, press **Join the consultation** on the booking page and on the consultant's page (**Open** next to the booking). At the end of the slot the call ends for both.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no JavaScript build: importmap serves `@purpleume/rtc` from [`vendor/javascript`](vendor/javascript). Without `REDIS_URL` the slots and bookings live in the memory of the one server process, and are gone when it stops.

## How it works

1. **Slots.** The consultant signs in with the passcode (a mock sign-in: a cookie signed with the passcode, see [`ConsultantSession`](app/models/consultant_session.rb)) and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap.
2. **Booking.** `POST /api/bookings` holds the slot for the client and creates a Stripe Checkout Session with the booking id in its metadata, with `Stripe::Checkout::Session.create(...)` and the idempotency key `checkout-<booking>`. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. `BookingStore` changes slots only while it holds a lock: `Rails.cache.write(..., unless_exist: true)`, which is `SET NX` on Redis and so is shared by every server process. The client gets a random id in an HttpOnly cookie; the booking page opens only in that browser.
3. **Payment.** Stripe sends the client back to the booking page, but that only shows the status: anyone could open that address. The booking becomes paid only when `checkout.session.completed` arrives with `payment_status: paid`, for the Checkout Session the server created for that booking. The webhook controller inherits `ActionController::API`, which has no CSRF check, and `Stripe::Webhook.construct_event` checks the signature over `request.raw_post`, the body exactly as it arrived. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once (the event id is kept for a week).
4. **Tokens.** `POST /api/bookings/:id/token` gives a token only for a paid booking, and only from five minutes before the start until the end. The server decides the room (`consultation-<uuid>`, a new one for each booking) and the identity (`consultant` or `client`); the browser sends neither. [`BookingToken`](app/models/booking_token.rb) calls `Purpleume::Token.mint` with the room, the identity, the name, a ttl of ten minutes, never past the end of the slot, the grants (camera and microphone) and `moderation: true`, so nobody can come back after the end with an old token. The token is an EdDSA JWT signed on this server with a key derived from the API key secret, as the [concepts page](https://purpleume.com/docs/concepts/) describes; the tests compare it with the SDKs' test vectors. The page passes the same route as `getToken`, so a reconnect is checked again.
5. **The call.** [`app/javascript/booking.js`](app/javascript/booking.js) calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and shows the other person on `trackSubscribed`. It shows "Reconnecting..." while the SDK reconnects.
6. **The end.** At the end of the slot each page leaves the call by itself. A thread of the web server ([`config/initializers/room_closer.rb`](config/initializers/room_closer.rb)) runs `RoomCloser` every 30 seconds, which closes the rooms of ended consultations with `DELETE /v1/rooms/{room}` and disconnects whoever is still in it.
7. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** Rails' `rate_limit` allows 120 requests a minute per IP address on `/api`, 10 bookings and 10 passcode tries per IP address in 10 minutes, and 30 token requests a minute.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets, and runs Puma as user `app` on `$PORT` (8080 by default), with the thread that closes rooms. `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `paid-consultation-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Then add the Stripe webhook (below).
- **Railway.** Create a service from this repository with the root directory `paid-consultation-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE` and `STRIPE_SECRET_KEY` in the service's variables. Give it a public domain, then add the Stripe webhook.

### The Stripe webhook when deployed

In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`. Put its signing secret (`whsec_...`) in `STRIPE_WEBHOOK_SECRET` and deploy again. Until then, clients can pay but their bookings stay "Waiting for Stripe".

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Bookings in a database.** Slots and bookings live in Redis. Keep them in your own database (Active Record models with a unique index on the consultant and the start time do the same job as the lock here), so that they survive and can be reported on. Give Redis the `noeviction` policy meanwhile (the Render Blueprint does).
- **Closing rooms.** Rooms are closed only while the web server runs. Each server process closes them, which does no harm. If you run the web server some other way than `bin/rails server`, run `bin/rails consultations:close_ended` from cron every minute instead.
- **Sign-in.** Replace the consultant's passcode with your real sign-in (Rails' authentication generator, for example). Give clients an account, or e-mail them a link to their booking: here a booking opens only in the browser it was made in.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refunds and no-shows.** Decide your rules for cancellations, refunds and people who do not come, and write them in your terms. This example has no cancellation or refund flow; refund from the Stripe dashboard. If the log ever shows `paid_for_taken_slot`, refund that payment.
- **Time zones.** Times are stored in UTC and shown in each visitor's own time zone. Say so on your pages, and send confirmations with the time zone written out.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid consultation continues with sound only. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also consultations that were paid for: set it high enough for your booked hours.
- **Proxies.** `request.remote_ip` trusts the `X-Forwarded-For` of the platform's proxy, so the rate limits count real addresses, and `config.assume_ssl` marks the cookies `Secure`. Behind your own proxy, add its address to `config.action_dispatch.trusted_proxies`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **The secrets.** They stay in the server's environment and are never written into the pages.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env`, `Set STRIPE_SECRET_KEY in .env` or `Set CONSULTANT_PASSCODE to at least 12 characters` | Add it to `.env` (or the service's variables) and restart |
| `PURPLEUME_API_SECRET is not an API key secret` in the log | Copy the whole secret, starting with `pum_sk_` |
| `Connection refused - connect(2) for 127.0.0.1:6379` in the log | `REDIS_URL` points at a Redis that is not running. Start it, or remove `REDIS_URL` on your computer |
| The booking stays "Waiting for Stripe to confirm the payment" | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the server changed the body |
| The webhook answers 500 and the log says `Set STRIPE_WEBHOOK_SECRET` | Set it, as in step 5 or "The Stripe webhook when deployed" |
| `This booking does not exist, or it was made in another browser` | Open the booking page in the browser you booked in |
| Join is greyed out | It opens five minutes before the start. Check the computer's clock and time zone |
| The call goes on after the end | The page leaves by itself; the room is closed by the web server's thread. Check the log for `room closer` errors, or run `bin/rails consultations:close_ended` |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `too many requests, slow down` | Too many requests from one address. Wait a little |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests with made-up secrets, the cache in memory, a stand-in for Stripe's API (`Payments.create_session`) and one for purpleUMe's REST API: the token against the SDKs' test vectors, the consultant's sign-in and slots, holding a slot and the Checkout Session it creates, payment only from a verified webhook (signed the way Stripe signs), repeated and expired deliveries, who may see a booking, the token's room, identity, grants, time window and lifetime, and closing ended rooms. No request leaves your computer. [`ci.sh`](ci.sh) runs them, then builds the Docker image and checks `GET /healthz`.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [concepts](https://purpleume.com/docs/concepts/), [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/), [Stripe Checkout](https://docs.stripe.com/payments/checkout), [Stripe webhooks](https://docs.stripe.com/webhooks).
