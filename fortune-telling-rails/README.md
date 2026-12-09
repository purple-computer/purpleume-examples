# Pay-per-minute video readings (Ruby on Rails)

The [fortune-telling](../fortune-telling/) example written as a Ruby on Rails application. A reader waits online. A client chooses the longest the reading may last, puts a hold for that amount on their card with Stripe Checkout, and the two meet in a one-to-one video call. The server counts the seconds the two were in the call together from purpleUMe's `participant.joined` and `participant.left` webhooks, and after the reading charges only the minutes used and releases the rest of the hold. purpleUMe checks both videos and blurs or hides what it flags.

Payments have been tried against a stand-in for Stripe's API only, not yet with Stripe's test mode or real cards. Test thoroughly with your Stripe test keys before using it in production.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

The purpleUMe [server SDKs](https://purpleume.com/docs/server-sdks/) are for Node.js, Python, Go and PHP; in Ruby, the two things they would do here are written out in `lib/`: signing connection tokens and checking webhook signatures. Both are tested against the test vectors of the purpleUMe SDKs.

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The three pages, and the JSON endpoints under `/api` they call |
| [`app/controllers/api/readings_controller.rb`](app/controllers/api/readings_controller.rb) | Starts a reading, shows its status, gives its tokens and ends it, with `rate_limit` |
| [`app/controllers/api/reader_controller.rb`](app/controllers/api/reader_controller.rb), [`app/controllers/concerns/reader_session.rb`](app/controllers/concerns/reader_session.rb) | The reader's mock sign-in in the Rails session, "Available", the list of readings |
| [`app/services/payments.rb`](app/services/payments.rb), [`app/controllers/api/stripe_webhooks_controller.rb`](app/controllers/api/stripe_webhooks_controller.rb) | Stripe, with the [`stripe`](https://rubygems.org/gems/stripe) gem: the Checkout Session that puts the hold, the webhook (the only place where a reading becomes paid for), the capture and the release |
| [`app/controllers/api/purpleume_webhooks_controller.rb`](app/controllers/api/purpleume_webhooks_controller.rb) | purpleUMe's webhook: who joined and left the reading's room, and when |
| [`app/services/billing.rb`](app/services/billing.rb) | The rules, without I/O: time together, the minutes, the price, when a reading ends |
| [`app/services/sweeper.rb`](app/services/sweeper.rb), [`app/services/sweep_loop.rb`](app/services/sweep_loop.rb), [`lib/tasks/readings.rake`](lib/tasks/readings.rake) | Ends readings and charges them: every 10 seconds in a thread of the server, from `bin/rails readings:sweep`, and from `GET /api/cron/sweep` |
| [`app/services/readings.rb`](app/services/readings.rb) | Readings and presences in `Rails.cache`, changed under locks kept in the cache |
| [`app/services/reading_tokens.rb`](app/services/reading_tokens.rb), [`lib/purpleume_token.rb`](lib/purpleume_token.rb) | Tokens for a reading's room, signed locally with Ruby's `openssl` (Ed25519) |
| [`lib/purpleume_webhook.rb`](lib/purpleume_webhook.rb) | The `Purpleume-Signature` check: HMAC-SHA256 of `t.body`, every `v1`, a constant-time comparison, 5 minutes of tolerance |
| [`lib/purpleume_rest.rb`](lib/purpleume_rest.rb) | `DELETE /v1/rooms/{room}` with `Net::HTTP`, which closes the room |
| [`app/views/pages/`](app/views/pages/), [`app/javascript/`](app/javascript/) | The client's page, the reader's page and the reading page: ERB views and plain JavaScript modules loaded with importmap-rails |
| [`vendor/javascript/@purpleume--rtc.js`](vendor/javascript/@purpleume--rtc.js) | [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports, pinned in [`config/importmap.rb`](config/importmap.rb) |
| [`test/`](test/) | The rules, the token and signature vectors, and the whole flow through the routes with stand-ins for Stripe and purpleUMe's REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | One container with Puma and the sweep, the Render Blueprint with a Key Value (Redis) instance, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with Bundler, a purpleUMe account, a Stripe account, the [Stripe CLI](https://docs.stripe.com/stripe-cli), and a tunnel that gives your computer a public `https://` address for purpleUMe's webhook (for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/)). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fortune-telling-rails
   bundle install
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, a passcode of 12 or more characters as `CONSULTANT_PASSCODE`, and the price of a minute in cents as `PRICE_PER_MINUTE` (150 is 1.50).
5. Start a tunnel to port 3000 in a second terminal, for example `cloudflared tunnel --url http://localhost:3000`. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<tunnel host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`. Put its signing secret (`whsec_...`) in `.env` as `PURPLEUME_WEBHOOK_SECRET`.
6. Forward Stripe's webhooks to your computer. In a third terminal:

   ```sh
   stripe login
   stripe listen --events payment_intent.amount_capturable_updated,checkout.session.expired --forward-to 127.0.0.1:3000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
7. Load `.env` into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

   In development, readings live in the memory of the server process, and are lost when it stops. Set `REDIS_URL` to keep them in Redis.
8. Open http://localhost:3000/reader, sign in with the passcode, and tick "Available for new readings". Keep the page open.
9. Open http://localhost:3000 in a private window, enter a name, choose 10 minutes and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the reading page, which offers Join as soon as Stripe's webhook arrives.
10. Join on the reading page, and on the reader's page (Open next to the client). The minutes count while you are both in the call. Press "End the reading" on either side; a few seconds later the page shows what was charged, and the payment appears in the Stripe dashboard.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database: readings live in `Rails.cache`, the client is a random id in an encrypted cookie, and the reader's sign-in is in the Rails session.

## How it works

1. **The reader.** The reader signs in with the passcode (a mock sign-in: the Rails session keeps a digest of the passcode, so changing the passcode signs the reader out) and ticks "Available". While the page is open it tells the server every 10 seconds; a client can start a reading only while the reader is available.
2. **The hold.** The client chooses the longest the reading may last (10, 20 or 30 minutes). `Payments#create_checkout` creates a Stripe Checkout Session for those minutes at `PRICE_PER_MINUTE`, with `capture_method: "manual"`: Stripe authorizes the amount on the card and holds it, without charging it yet. The reading id goes in the PaymentIntent's metadata. The client gets a random id in an encrypted cookie (`cookies.encrypted`); the reading page opens only in that browser.
3. **Paid for.** Stripe sends the client back to the reading page, but that only shows the status. The reading can start only when the webhook `payment_intent.amount_capturable_updated` arrives, its signature verified on `request.raw_post` with `Stripe::Webhook.construct_event`, for a PaymentIntent of the reading's id that waits to be captured (`requires_capture`) with the whole amount in the reading's currency. `checkout.session.expired` marks a reading that was never paid for. A delivery that arrives twice is applied once (the event id is remembered for a week).
4. **Tokens.** `POST /api/readings/:id/token` gives a token only for a reading that is paid for and has not ended. The server decides the room (a new one for each reading, `reading-<id>`) and the identity (`reader` or `client`); the browser sends neither. [`lib/purpleume_token.rb`](lib/purpleume_token.rb) signs it locally, as the [concepts page](https://purpleume.com/docs/concepts/) describes: the key id from the secret, an Ed25519 key derived with two HMACs, the claims as JSON with the grants written out (camera and microphone, no messages) and `moderation: true`. A token is valid for five minutes, for joining; the SDK asks for a new one (`getToken`) when it reconnects, and an ended reading gets none.
5. **CSRF.** The pages and their JSON endpoints share Rails' CSRF protection: the layout has `csrf_meta_tags`, and [`app/javascript/api.js`](app/javascript/api.js) sends the token in `X-CSRF-Token`. Signing in starts a new session with a new token, which the sign-in answer gives to the page. The two webhook controllers skip the check; their signatures decide what is trusted.
6. **Counting the minutes.** purpleUMe sends `participant.joined` and `participant.left` for every connection, each with the time it happened (`created`) and the connection's `sid`; `participant.left` also has `durationSeconds`. The webhook controller verifies each delivery on `request.raw_post` with [`lib/purpleume_webhook.rb`](lib/purpleume_webhook.rb) and keeps, for each `sid`, when it joined and when it left. `Billing.together_seconds` counts the seconds during which a `reader` connection and a `client` connection were both in the room. Two connections of the same person at once (a reconnect, a second tab) count once.
   - **Repeated deliveries.** An event id that was handled is skipped. Each event also only sets fields of its own connection that no other event sets, so applying one twice gives the same result.
   - **Order.** Deliveries are not ordered. A `participant.left` that arrives before its `participant.joined` gives the join time as `created` minus `durationSeconds`, until the `joined` arrives.
7. **The price.** The first 30 seconds together are free (time to check the picture and sound). From then on every started minute counts: 30 to 60 seconds is one minute, 61 to 120 two, and so on, never more than the minutes the client chose. All of this is in [`app/services/billing.rb`](app/services/billing.rb), with its tests.
8. **The end.** A reading ends when either side presses "End the reading", when its minutes are used up, when the room has been empty for two minutes, when nobody joined within an hour, or 30 minutes after the minutes it was bought for. When it ends by a button, by its minutes or by overtime, the server closes the room with `DELETE /v1/rooms/{room}`, which disconnects whoever is still in it. Nothing after the end counts.
9. **The charge.** Once every connection has left (or a minute after the end, if a `participant.left` is late), the server captures the minutes times the price, and Stripe releases the rest of the hold. With nothing to charge, it cancels the PaymentIntent and the whole hold is released. Only one caller can start the charge (`Readings#claim_settle` changes the state under the reading's lock), the minutes are fixed the first time, and Stripe's idempotency key makes a retry after a network error safe.
10. **When the server does this.** `bin/rails server` starts a thread that sweeps the readings every 10 seconds ([`config/initializers/sweep_loop.rb`](config/initializers/sweep_loop.rb)). `bin/rails readings:sweep` does one round, for a cron job, and `GET /api/cron/sweep` does the same for a platform's cron; with `CRON_SECRET` set, it accepts only `Authorization: Bearer <CRON_SECRET>`. With several processes, each one sweeps; the locks let one of them win each step. (The Laravel version also sweeps after page requests; here the thread covers that.)
11. **Locks.** `Readings` changes a reading only while it holds a lock written with `Rails.cache.write(..., unless_exist: true)`: Redis' `SET NX` in production, the memory store's monitor on your computer.
12. **Limits.** Rails' `rate_limit` counts requests per client (or session) and per IP address: starting readings, asking for the status, tokens, the reader's sign-in and the cron endpoint.
13. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.

## Webhooks

The minutes come from purpleUMe's webhook: **without it, nothing is counted and every reading is released without a charge.**

1. Deploy the application, so that it has a public `https://` address (on your computer, a tunnel: see Run it).
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

Both webhook controllers verify the signature over `request.raw_post`, the body exactly as it arrived, before anything reads it. If the endpoint was down during a reading, purpleUMe retries for about a day, and the events are also in `GET /v1/events` for 30 days. A reading is charged at most a minute after it ends, so events that arrive later than that are not counted: see "Before you go live".

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development and test ones, precompiles the stylesheet and the scripts, and runs Puma as user `app` on `$PORT` (8080). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `fortune-telling-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, generates `SECRET_KEY_BASE` and `CRON_SECRET`, sets `FORCE_SSL=1`, and asks for `PURPLEUME_API_SECRET`, `PURPLEUME_WEBHOOK_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` (start with the `sk_test_...` key) and `STRIPE_WEBHOOK_SECRET`.
- **Railway.** Create a service from this repository with the root directory `fortune-telling-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `SECRET_KEY_BASE` (from `bin/rails secret`), `FORCE_SSL=1` and the values above in the service's variables. Give it a public domain.

Then add both webhooks with the service's address: purpleUMe's as in [Webhooks](#webhooks), and in the Stripe dashboard (test mode), under Developers, Webhooks, an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `payment_intent.amount_capturable_updated` and `checkout.session.expired`. Set its signing secret as `STRIPE_WEBHOOK_SECRET`, and deploy again.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the reader's passcode with your real sign-in (Rails' authentication generator, for example), and give clients an account or e-mail them a link to their reading: here a reading opens only in the browser it was started in. For several readers, give each their own identity and list of clients.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Holds.** A hold on a card lasts about seven days, and some cards and banks show it to the client as a charge until it is released. Say so on your page. A reading here ends at most 30 minutes after its minutes, well within that.
- **Your terms.** Decide your rules for the free first seconds, for a reading the reader ends early, for a connection that fails, and for refunds, and write them in your terms. Refund from the Stripe dashboard.
- **Late webhooks.** The charge is decided at most a minute after the end, from the events that arrived by then. If your endpoint was down, compare with `GET /v1/events` and correct by hand, or wait longer before charging (`SETTLE_WAIT_MS` in [`app/services/billing.rb`](app/services/billing.rb)).
- **The minimum charge.** Stripe has a [minimum amount](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts) per charge (50 cents in USD). Set `PRICE_PER_MINUTE` at or above it, or charge a minimum of more than one minute.
- **Receipts and records.** Turn on Stripe's e-mail receipts, and keep readings in your own database (Active Record models) for as long as your accounting requires. Here, readings in the cache expire after 60 days.
- **Redis.** Set `REDIS_URL` in production. Without it, readings live in the memory of one Puma process: they are lost on every deploy, and the locks are not shared between processes or servers. Give Redis a policy that does not evict keys (`noeviction`, as in the Blueprint).
- **Readings and the law.** Where you offer fortune telling or similar readings for money, consumer-protection rules can apply (for example, about prices shown in advance and about vulnerable clients). Check them for the places you serve.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid reading continues with sound only. The page shows a notice meanwhile. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also readings that were paid for.
- **SECRET_KEY_BASE.** It signs the session and encrypts the client's cookie. When it is empty, the example derives one from the API key secret; set your own (the Render Blueprint generates one).
- **The secrets.** They stay in the server's environment, never in the image, the pages or the repository.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY`, `Set PRICE_PER_MINUTE` or `Set CONSULTANT_PASSCODE` | Add it to `.env` and start the server again, or to the service's environment variables and deploy again |
| `The reader is not available right now` | Open `/reader`, sign in and tick "Available". The reader counts as away 30 seconds after the page is closed |
| `Reload the page and try again.` | The CSRF token of the page is from an older session: reload the page |
| The reading stays "Waiting for Stripe to confirm the hold" | The Stripe webhook did not arrive. On your computer, check that `stripe listen` is running with the two events and that `STRIPE_WEBHOOK_SECRET` is the secret it printed |
| "Together" stays at 0:00 in a call | purpleUMe's webhook does not arrive. Check the endpoint's deliveries in the dashboard, the tunnel, and `PURPLEUME_WEBHOOK_SECRET` |
| `Rejected a delivery: mismatch` in the log | The signing secret does not match the endpoint, or something between purpleUMe and the application changed the body |
| A reading never shows what was charged | The server's sweep thread is not running (a server started some other way than `bin/rails server`): set `SWEEP_IN_PROCESS=1`, or call `bin/rails readings:sweep` or `GET /api/cron/sweep` from a cron job |
| Readings disappear after a restart | Set `REDIS_URL` |
| `This reading does not exist, or it was started in another browser` | Open the reading page in the browser you paid in |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests of the rules (the time together from joined and left events in any order and repeated, reconnects, the free seconds, rounding up and the cap, when a reading ends and when it is charged), of `lib/purpleume_token.rb` against the SDKs' token vectors and of `lib/purpleume_webhook.rb` against their signature vectors, and of the whole flow through the routes: the reader's sign-in, the CSRF check, starting a reading and the Checkout Session it asks Stripe for, both webhooks with signed deliveries and wrong signatures, tokens only for the two people of a paid reading, closing the room, charging once with the idempotency key, also when a capture fails, and releasing a reading nobody joined. A stand-in for Stripe's API runs on `127.0.0.1` ([`test/support/fake_stripe.rb`](test/support/fake_stripe.rb)) and one for purpleUMe's REST API replaces the client, so they need neither Redis nor an account. [`ci.sh`](ci.sh) runs the same.

More: [documentation](https://purpleume.com/docs/), [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [concepts: tokens](https://purpleume.com/docs/concepts/), [Stripe: place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), [Stripe webhooks](https://docs.stripe.com/webhooks).
