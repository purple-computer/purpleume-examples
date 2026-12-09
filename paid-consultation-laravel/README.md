# Paid video consultations (Laravel)

The [paid-consultation](../paid-consultation/) example written as a Laravel application. A consultant publishes time slots, a client books one and pays with Stripe Checkout, and the two meet in a one-to-one video call that opens a few minutes before the slot and closes when it ends. purpleUMe checks both videos and blurs or hides what it flags. Controllers mint the tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk), [stripe-php](https://github.com/stripe/stripe-php) talks to Stripe, Laravel's scheduler closes the rooms of ended consultations, and the pages use [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) bundled by Vite.

Payments use Stripe Checkout in test mode only. Real payments have not been tested; test thoroughly before using it in production.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The consultant's routes (behind the `consultant` middleware), the client's routes, the Stripe webhook, and the pages |
| [`app/Services/Bookings.php`](app/Services/Bookings.php), [`app/Services/Rules.php`](app/Services/Rules.php) | Slots and bookings in Laravel's cache, changed under one cache lock, and the rules: holding a slot, the token's time window and lifetime |
| [`app/Services/Payments.php`](app/Services/Payments.php) | Stripe Checkout and the Stripe webhook: the only place where a booking becomes paid |
| [`app/Services/BookingTokens.php`](app/Services/BookingTokens.php) | Tokens for a paid booking's room with the PHP SDK |
| [`app/Services/RoomCloser.php`](app/Services/RoomCloser.php), [`routes/console.php`](routes/console.php) | The `consultations:close-ended` command, run by the scheduler every 30 seconds |
| [`app/Http/Controllers/`](app/Http/Controllers) | The consultant's sign-in and slots, booking, the booking's status and token, the Stripe webhook |
| [`resources/views/`](resources/views), [`resources/js/`](resources/js) | The client's page (`/`), the consultant's page (`/consultant`), and the booking page with the call for both sides |
| [`tests/`](tests) | Tests of the sign-in and slots, booking and Checkout, the webhook, the tokens and closing rooms, with Stripe and purpleUMe replaced by fakes |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/) and the scheduler, Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, a Stripe account, the [Stripe CLI](https://docs.stripe.com/stripe-cli), and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server. Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-consultation-laravel
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `CONSULTANT_PASSCODE`.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to 127.0.0.1:8000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Start the application, the scheduler and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer, in three terminals:

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

   ```sh
   php artisan schedule:work
   ```

7. Open http://localhost:8000/consultant, sign in with the passcode, and publish a slot that starts in a few minutes.
8. Open http://localhost:8000 in a private window, book the slot, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the booking page, which says "Paid" as soon as the webhook arrives (`stripe listen` shows it).
9. From five minutes before the start, press **Join the consultation** on the booking page and on the consultant's page (**Open** next to the booking). At the end of the slot the call ends for both.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no `APP_KEY`: it has no sessions, and the slots and bookings live in Redis.

## How it works

1. **Slots.** The consultant signs in with the passcode (a mock sign-in: a cookie signed with the passcode, checked by the `consultant` middleware) and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap.
2. **Booking.** `POST /api/bookings` holds the slot for the client and creates a Stripe Checkout Session with the booking id in its metadata, with `$stripe->checkout->sessions->create(...)` and the idempotency key `checkout-<booking>`. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. `Bookings` changes slots only while it holds `Cache::lock('pc:lock')`, which Redis shares between every PHP worker. The client gets a random id in a cookie; the booking page opens only in that browser.
3. **Payment.** Stripe sends the client back to the booking page, but that only shows the status: anyone could open that address. The booking becomes paid only when `checkout.session.completed` arrives with `payment_status: paid`, for the Checkout Session the server created for that booking. The webhook route is in `routes/api.php`, which has no CSRF check, and `Stripe\Webhook::constructEvent` checks the signature over `$request->getContent()`, the body exactly as it arrived. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once (`Cache::add` on the event id, kept for a week).
4. **Tokens.** `POST /api/bookings/{id}/token` gives a token only for a paid booking, and only from five minutes before the start until the end. The server decides the room (`consultation-<uuid>`, a new one for each booking) and the identity (`consultant` or `client`); the browser sends neither. `BookingTokens` calls `$tokens->mint(room:, identity:, name:, ttl:, grants: new Grants(...), moderation: true)` with a ttl of ten minutes, never past the end of the slot, so nobody can come back after the end with an old token. The page passes the same route as `getToken`, so a reconnect is checked again.
5. **The call.** `resources/js/booking.js` calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and shows the other person on `trackSubscribed`. It shows "Reconnecting..." while the SDK reconnects.
6. **The end.** At the end of the slot each page leaves the call by itself. The scheduler runs `consultations:close-ended` every 30 seconds ([`routes/console.php`](routes/console.php)), which closes the rooms of ended consultations with `$client->rooms->close($room)` and disconnects whoever is still in it.
7. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** Named rate limiters in [`AppServiceProvider`](app/Providers/AppServiceProvider.php) allow 120 requests a minute per IP address on `/api`, 10 bookings and 10 passcode tries per IP address in 10 minutes, and 30 token requests a minute.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages with Node.js, installs the PHP packages without the development ones, and runs [`start.sh`](start.sh) as user `app`: the scheduler (`php artisan schedule:work`) in the background and FrankenPHP on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `paid-consultation-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Then add the Stripe webhook (below).
- **Railway.** Create a service from this repository with the root directory `paid-consultation-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE` and `STRIPE_SECRET_KEY` in the service's variables. Give it a public domain, then add the Stripe webhook.

### The Stripe webhook when deployed

In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`. Put its signing secret (`whsec_...`) in `STRIPE_WEBHOOK_SECRET` and deploy again. Until then, clients can pay but their bookings stay "Waiting for Stripe".

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Bookings in a database.** Slots and bookings live in Redis. Keep them in your own database (Eloquent models with a unique index on the consultant and the start time do the same job as the cache lock here), so that they survive and can be reported on.
- **The scheduler.** Rooms are closed only while `schedule:work` runs. In the container `start.sh` starts it; on your own servers, run `php artisan schedule:run` from cron every minute, or keep `schedule:work` under Supervisor. Run it on one server only.
- **Sign-in.** Replace the consultant's passcode with your real sign-in. Give clients an account, or e-mail them a link to their booking: here a booking opens only in the browser it was made in.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refunds and no-shows.** Decide your rules for cancellations, refunds and people who do not come, and write them in your terms. This example has no cancellation or refund flow; refund from the Stripe dashboard. If the log ever shows `paid_for_taken_slot`, refund that payment.
- **Time zones.** Times are stored in UTC and shown in each visitor's own time zone. Say so on your pages, and send confirmations with the time zone written out.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid consultation continues with sound only. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also consultations that were paid for: set it high enough for your booked hours.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secrets.** They stay in the server's environment. Do not give them names that start with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env`, `Set STRIPE_SECRET_KEY in .env` or `Set CONSULTANT_PASSCODE to at least 12 characters` | Add it to `.env` (or the service's variables) and restart |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| The booking stays "Waiting for Stripe to confirm the payment" | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the server changed the body |
| `This booking does not exist, or it was made in another browser` | Open the booking page in the browser you booked in |
| Join is greyed out | It opens five minutes before the start. Check the computer's clock and time zone |
| The call goes on after the end | The page leaves by itself; the room is closed by the scheduler. Check that `php artisan schedule:work` runs |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests with made-up secrets, the cache in memory, a stand-in for Stripe's API (stripe-php's HTTP client) and one for purpleUMe's REST API: the consultant's sign-in and slots, holding a slot and the Checkout Session it creates, payment only from a verified webhook (signed the way Stripe signs), repeated and expired deliveries, who may see a booking, the token's room, identity, grants, time window and lifetime, and the scheduled command that closes ended rooms. No request leaves your computer.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [Stripe Checkout](https://docs.stripe.com/payments/checkout), [Stripe webhooks](https://docs.stripe.com/webhooks).
