# Pay-per-minute video readings (Laravel)

The [fortune-telling](../fortune-telling/) example written as a Laravel application. A reader waits online. A client chooses the longest the reading may last, puts a hold for that amount on their card with Stripe Checkout, and the two meet in a one-to-one video call. The server counts the seconds the two were in the call together from purpleUMe's `participant.joined` and `participant.left` webhooks, and after the reading charges only the minutes used and releases the rest of the hold. purpleUMe checks both videos and blurs or hides what it flags.

Payments have been tried against a stand-in for Stripe's API only, not yet with Stripe's test mode or real cards. Test thoroughly with your Stripe test keys before using it in production.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The endpoints the pages call, with their middleware and rate limits, and the three pages |
| [`app/Http/Controllers/ReadingController.php`](app/Http/Controllers/ReadingController.php) | Starts a reading, shows its status, gives its tokens and ends it |
| [`app/Http/Controllers/ReaderController.php`](app/Http/Controllers/ReaderController.php), [`app/Services/ReaderSession.php`](app/Services/ReaderSession.php) | The reader's mock sign-in, "Available", the list of readings |
| [`app/Services/Payments.php`](app/Services/Payments.php), [`app/Http/Controllers/StripeWebhookController.php`](app/Http/Controllers/StripeWebhookController.php) | Stripe: the Checkout Session that puts the hold, the webhook (the only place where a reading becomes paid for), the capture and the release |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php) | purpleUMe's webhook: who joined and left the reading's room, and when |
| [`app/Services/Billing.php`](app/Services/Billing.php) | The rules, without I/O: time together, the minutes, the price, when a reading ends |
| [`app/Services/Sweeper.php`](app/Services/Sweeper.php), [`routes/console.php`](routes/console.php) | Ends readings and charges them: after page requests, every 30 seconds from the scheduler, and from `GET /api/cron/sweep` |
| [`app/Services/Readings.php`](app/Services/Readings.php) | Readings and presences in Laravel's cache, changed under its locks |
| [`app/Services/ReadingTokens.php`](app/Services/ReadingTokens.php) | Tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) |
| [`resources/views/`](resources/views/), [`resources/js/`](resources/js/) | The client's page, the reader's page and the reading page, with `@purpleume/rtc` bundled by Vite |
| [`Dockerfile`](Dockerfile), [`start.sh`](start.sh), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/) and the scheduler, Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, a Stripe account, the [Stripe CLI](https://docs.stripe.com/stripe-cli), a tunnel that gives your computer a public `https://` address for purpleUMe's webhook (for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/)), and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server. Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fortune-telling-laravel
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, a passcode of 12 or more characters as `CONSULTANT_PASSCODE`, and the price of a minute in cents as `PRICE_PER_MINUTE` (150 is 1.50).
5. Start a tunnel to port 8000 in a second terminal, for example `cloudflared tunnel --url http://localhost:8000`. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<tunnel host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`. Put its signing secret (`whsec_...`) in `.env` as `PURPLEUME_WEBHOOK_SECRET`.
6. Forward Stripe's webhooks to your computer. In a third terminal:

   ```sh
   stripe login
   stripe listen --events payment_intent.amount_capturable_updated,checkout.session.expired --forward-to 127.0.0.1:8000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
7. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer, in two terminals:

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

   ```sh
   php artisan schedule:work
   ```

8. Open http://localhost:8000/reader, sign in with the passcode, and tick "Available for new readings". Keep the page open.
9. Open http://localhost:8000 in a private window, enter a name, choose 10 minutes and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the reading page, which offers Join as soon as Stripe's webhook arrives.
10. Join on the reading page, and on the reader's page (Open next to the client). The minutes count while you are both in the call. Press "End the reading" on either side; a few seconds later the page shows what was charged, and the payment appears in the Stripe dashboard.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no `APP_KEY`: readings live in Redis through Laravel's cache, the client is a random id in a cookie, and the reader a cookie signed with the passcode.

## How it works

1. **The reader.** The reader signs in with the passcode (a mock sign-in: a cookie signed with the passcode) and ticks "Available". While the page is open it tells the server every 10 seconds; a client can start a reading only while the reader is available.
2. **The hold.** The client chooses the longest the reading may last (10, 20 or 30 minutes). `Payments::createCheckout` creates a Stripe Checkout Session for those minutes at `PRICE_PER_MINUTE`, with `capture_method: manual`: Stripe authorizes the amount on the card and holds it, without charging it yet. The reading id goes in the PaymentIntent's metadata. The `client` middleware gives the client a random id in a cookie; the reading page opens only in that browser.
3. **Paid for.** Stripe sends the client back to the reading page, but that only shows the status. The reading can start only when the webhook `payment_intent.amount_capturable_updated` arrives, its signature verified on `$request->getContent()` with `Stripe\Webhook::constructEvent`, for a PaymentIntent of the reading's id that waits to be captured (`requires_capture`) with the whole amount in the reading's currency. `checkout.session.expired` marks a reading that was never paid for. A delivery that arrives twice is applied once (the event id is remembered for a week).
4. **Tokens.** `ReadingController::token` gives a token only for a reading that is paid for and has not ended. The server decides the room (a new one for each reading, `reading-<id>`) and the identity (`reader` or `client`); the browser sends neither. A token is valid for five minutes, for joining; the SDK asks for a new one (`getToken`) when it reconnects, and an ended reading gets none.
5. **Counting the minutes.** purpleUMe sends `participant.joined` and `participant.left` for every connection, each with the time it happened (`created`) and the connection's `sid`; `participant.left` also has `durationSeconds`. `PurpleumeWebhookController` verifies each delivery with `Purpleume\Webhook::verify` on the raw body and keeps, for each `sid`, when it joined and when it left. `Billing::togetherSeconds` counts the seconds during which a `reader` connection and a `client` connection were both in the room. Two connections of the same person at once (a reconnect, a second tab) count once.
   - **Repeated deliveries.** An event id that was handled is skipped. Each event also only sets fields of its own connection that no other event sets, so applying one twice gives the same result.
   - **Order.** Deliveries are not ordered. A `participant.left` that arrives before its `participant.joined` gives the join time as `created` minus `durationSeconds`, until the `joined` arrives.
6. **The price.** The first 30 seconds together are free (time to check the picture and sound). From then on every started minute counts: 30 to 60 seconds is one minute, 61 to 120 two, and so on, never more than the minutes the client chose. All of this is in [`app/Services/Billing.php`](app/Services/Billing.php), with its tests.
7. **The end.** A reading ends when either side presses "End the reading", when its minutes are used up, when the room has been empty for two minutes, when nobody joined within an hour, or 30 minutes after the minutes it was bought for. When it ends, the server closes the room with `$client->rooms->close($room)`, which disconnects whoever is still in it. Nothing after the end counts.
8. **The charge.** Once every connection has left (or a minute after the end, if a `participant.left` is late), the server captures the minutes times the price, and Stripe releases the rest of the hold. With nothing to charge, it cancels the PaymentIntent and the whole hold is released. Only one request can start the charge (`Readings::claimSettle` changes the state under the reading's cache lock), the minutes are fixed the first time, and Stripe's idempotency key makes a retry after a network error safe.
9. **When the server does this.** The pages ask for the status every few seconds, and after answering (Laravel's `defer`), the server looks at the readings that are paid for, at most once every 10 seconds. `php artisan schedule:work` runs `readings:sweep` every 30 seconds; the Docker image starts it next to the web server ([`start.sh`](start.sh)). `GET /api/cron/sweep` does the same for a platform's cron job; with `CRON_SECRET` set, it accepts only `Authorization: Bearer <CRON_SECRET>`.
10. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.

## Webhooks

The minutes come from purpleUMe's webhook: **without it, nothing is counted and every reading is released without a charge.**

1. Deploy the application, so that it has a public `https://` address (on your computer, a tunnel: see Run it).
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

Both webhook routes are in `routes/api.php`, which has no CSRF check, and both controllers verify the signature over the body exactly as it arrived. If the endpoint was down during a reading, purpleUMe retries for about a day, and the events are also in `GET /v1/events` for 30 days. A reading is charged at most a minute after it ends, so events that arrive later than that are not counted: see "Before you go live".

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP and the scheduler as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `fortune-telling-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, generates `CRON_SECRET`, and asks for `PURPLEUME_API_SECRET`, `PURPLEUME_WEBHOOK_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` (start with the `sk_test_...` key) and `STRIPE_WEBHOOK_SECRET`.
- **Railway.** Create a service from this repository with the root directory `fortune-telling-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, and the values above, in the service's variables. Give it a public domain.

Then add both webhooks with the service's address: purpleUMe's as in [Webhooks](#webhooks), and in the Stripe dashboard (test mode), under Developers, Webhooks, an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `payment_intent.amount_capturable_updated` and `checkout.session.expired`. Set its signing secret as `STRIPE_WEBHOOK_SECRET`, and deploy again.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the reader's passcode with your real sign-in (Laravel's own authentication, for example), and give clients an account or e-mail them a link to their reading: here a reading opens only in the browser it was started in. For several readers, give each their own identity and list of clients.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Holds.** A hold on a card lasts about seven days, and some cards and banks show it to the client as a charge until it is released. Say so on your page. A reading here ends at most 30 minutes after its minutes, well within that.
- **Your terms.** Decide your rules for the free first seconds, for a reading the reader ends early, for a connection that fails, and for refunds, and write them in your terms. Refund from the Stripe dashboard.
- **Late webhooks.** The charge is decided at most a minute after the end, from the events that arrived by then. If your endpoint was down, compare with `GET /v1/events` and correct by hand, or wait longer before charging (`SETTLE_WAIT_MS` in [`app/Services/Billing.php`](app/Services/Billing.php)).
- **The minimum charge.** Stripe has a [minimum amount](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts) per charge (50 cents in USD). Set `PRICE_PER_MINUTE` at or above it, or charge a minimum of more than one minute.
- **Receipts and records.** Turn on Stripe's e-mail receipts, and keep readings in your own database (Eloquent models) for as long as your accounting requires. Here, readings in the cache expire after 60 days.
- **Redis.** Keep `CACHE_STORE=redis`. The locks of the `file` store are not shared between servers, and the `array` store forgets everything after each request.
- **Readings and the law.** Where you offer fortune telling or similar readings for money, consumer-protection rules can apply (for example, about prices shown in advance and about vulnerable clients). Check them for the places you serve.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid reading continues with sound only. The page shows a notice meanwhile. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also readings that were paid for.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secrets.** They stay in the server's environment. Do not give any of them a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY`, `Set PRICE_PER_MINUTE` or `Set CONSULTANT_PASSCODE` | Add it to `.env` and restart, or to the service's environment variables and deploy again |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| `The reader is not available right now` | Open `/reader`, sign in and tick "Available". The reader counts as away 30 seconds after the page is closed |
| The reading stays "Waiting for Stripe to confirm the hold" | The Stripe webhook did not arrive. On your computer, check that `stripe listen` is running with the two events and that `STRIPE_WEBHOOK_SECRET` is the secret it printed |
| "Together" stays at 0:00 in a call | purpleUMe's webhook does not arrive. Check the endpoint's deliveries in the dashboard, the tunnel, and `PURPLEUME_WEBHOOK_SECRET` |
| A reading never shows what was charged | Nothing runs the sweep: keep a page open, run `php artisan schedule:work`, or call `GET /api/cron/sweep` from a cron job |
| A webhook answers 400 | The signing secret does not match the endpoint, or something between the sender and the application changed the body |
| `This reading does not exist, or it was started in another browser` | Open the reading page in the browser you paid in |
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

runs the tests of the rules (the time together from joined and left events in any order and repeated, reconnects, the free seconds, rounding up and the cap, when a reading ends and when it is charged) and of the endpoints: the reader's sign-in, starting a reading and the Checkout Session it asks Stripe for, both webhooks with signed deliveries and wrong signatures, tokens only for the two people of a paid reading, closing the room, and charging once, also when a capture fails or two sweeps run at once. The cache is in memory, and stand-ins answer for purpleUMe's REST API and for Stripe's API, so they need neither Redis nor an account.

To try the Stripe requests without a Stripe account, run [stripe-mock](https://github.com/stripe/stripe-mock), set `STRIPE_SECRET_KEY=sk_test_123` and `STRIPE_API_BASE=http://127.0.0.1:12111`, and start the application. Checkout Sessions, captures and cancellations then go to stripe-mock. It answers with fixed examples, so the Checkout address it gives is not a page you can pay on, and the Stripe webhook has to be sent by your test.

More: [documentation](https://purpleume.com/docs/), [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [Stripe: place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), [Stripe webhooks](https://docs.stripe.com/webhooks).
