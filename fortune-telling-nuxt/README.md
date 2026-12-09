# Pay-per-minute video readings (Nuxt)

The [fortune-telling](../fortune-telling/) example written as a Nuxt application. A reader waits online. A client chooses the longest the reading may last, puts a hold for that amount on their card with Stripe Checkout, and the two meet in a one-to-one video call. The server counts the seconds the two were in the call together from purpleUMe's `participant.joined` and `participant.left` webhooks, and after the reading charges only the minutes used and releases the rest of the hold. purpleUMe checks both videos and blurs or hides what it flags.

**Status:** This example has not yet been tested on Vercel, Render or Upstash. It runs locally as described below. If you hit a problem, please open an issue.

Payments have been tried against a stand-in for the Stripe API only (like the one in [`test/fake-stripe.ts`](test/fake-stripe.ts)), not yet with Stripe's test mode or real cards. Test thoroughly with your Stripe test keys before using it in production.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Render・Upstash での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

支払いは Stripe API の代わりのサーバー（[`test/fake-stripe.ts`](test/fake-stripe.ts) と同様のもの）でだけ試しています。Stripe のテストモードや本物のカードではまだ試していないので、本番で使う前に Stripe のテスト用のキーで十分に確かめてください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fortune-telling-nuxt&project-name=fortune-telling-nuxt&repository-name=fortune-telling-nuxt&env=PURPLEUME_API_SECRET,CONSULTANT_PASSCODE,STRIPE_SECRET_KEY,PRICE_PER_MINUTE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20reader%2C%20your%20Stripe%20test%20secret%20key%20(sk_test_...)%20and%20the%20price%20of%20a%20minute%20in%20cents&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Ffortune-telling-nuxt%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for readings, and asks for four values. After the first deployment, add the two webhooks as described in [Deploy it](#deploy-it). [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/pages/index.vue`](app/pages/index.vue) | The client's page: the price, the longest reading, and the way to Stripe |
| [`app/pages/reader/index.vue`](app/pages/reader/index.vue), [`ReaderSignIn.vue`](app/components/ReaderSignIn.vue), [`ReaderReadings.vue`](app/components/ReaderReadings.vue) | The reader's page: sign-in, "Available", the clients who paid and are waiting |
| [`app/components/ReadingCall.client.vue`](app/components/ReadingCall.client.vue), [`app/composables/useReadingCall.ts`](app/composables/useReadingCall.ts) | Both sides of a reading: the status, the minutes so far and the call, with `@purpleume/rtc`; rendered in the browser only |
| [`server/api/readings.post.ts`](server/api/readings.post.ts) | Starts a reading and creates the Stripe Checkout Session that puts a hold on the card |
| [`server/api/readings/[id]/token.post.ts`](server/api/readings/[id]/token.post.ts) | A token for the reading's room, once it is paid for and until it ends |
| [`server/api/webhooks/stripe.post.ts`](server/api/webhooks/stripe.post.ts), [`server/lib/stripe.ts`](server/lib/stripe.ts) | The Stripe webhook (the only place where a reading becomes paid for), the capture and the release |
| [`server/api/webhooks/purpleume.post.ts`](server/api/webhooks/purpleume.post.ts), [`server/lib/purpleume-webhook.ts`](server/lib/purpleume-webhook.ts) | purpleUMe's webhook: who joined and left the reading's room, and when |
| [`server/lib/billing.ts`](server/lib/billing.ts) | The rules, without I/O: time together, the minutes, the price, when a reading ends |
| [`server/lib/sweep.ts`](server/lib/sweep.ts), [`server/api/cron/sweep.get.ts`](server/api/cron/sweep.get.ts), [`server/plugins/sweep.ts`](server/plugins/sweep.ts) | Ends readings and charges them |
| [`server/utils/fortune.ts`](server/utils/fortune.ts) | Shared by the routes: the private runtime config, the cookies, tokens, limits |
| [`server/lib/memory-store.ts`](server/lib/memory-store.ts), [`server/lib/redis-store.ts`](server/lib/redis-store.ts) | Readings: in memory in one server process, in Redis when it is deployed |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`vercel.json`](vercel.json) | The Node.js server in a container, the Render Blueprint, and the Vercel cron job |

## Run it

You need Node.js 22.22 or later, a purpleUMe account, a Stripe account, the [Stripe CLI](https://docs.stripe.com/stripe-cli), and a tunnel that gives your computer a public `https://` address for purpleUMe's webhook, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fortune-telling-nuxt
   npm install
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
7. Start the application:

   ```sh
   npm run dev
   ```

8. Open http://localhost:3000/reader, sign in with the passcode, and tick "Available for new readings". Keep the page open.
9. Open http://localhost:3000 in a private window, enter a name, choose 10 minutes and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the reading page, which offers Join as soon as Stripe's webhook arrives.
10. Join on the reading page, and on the reader's page (Open next to the client). The minutes count while you are both in the call. Press "End the reading" on either side; a few seconds later the page shows what was charged, and the payment appears in the Stripe dashboard.

Use headphones or mute the speakers, or the windows will feed back. On your computer readings are kept in memory, so they are gone when the server restarts. `npm run build` and `npm start` run the built server, as in production.

## How it works

1. **The reader.** The reader signs in with the passcode (a mock sign-in: a cookie signed with the passcode) and ticks "Available". While the page is open it tells the server every 10 seconds; a client can start a reading only while the reader is available.
2. **The hold.** The client chooses the longest the reading may last (10, 20 or 30 minutes). [`server/api/readings.post.ts`](server/api/readings.post.ts) creates a Stripe Checkout Session for those minutes at `PRICE_PER_MINUTE`, with `capture_method: manual`: Stripe authorizes the amount on the card and holds it, without charging it yet. The reading id goes in the PaymentIntent's metadata. The client gets a random id in a cookie; the reading page opens only in that browser.
3. **Paid for.** Stripe sends the client back to the reading page, but that only shows the status. The reading can start only when the webhook `payment_intent.amount_capturable_updated` arrives, its signature verified on the raw body (`readRawBody`, never `readBody`), for a PaymentIntent of the reading's id that waits to be captured (`requires_capture`) with the whole amount in the reading's currency. `checkout.session.expired` marks a reading that was never paid for. A delivery that arrives twice is applied once (the event id is remembered for a week).
4. **Tokens.** The server gives a token only for a reading that is paid for and has not ended. The server decides the room (a new one for each reading, `reading-<id>`) and the identity (`reader` or `client`); the browser sends neither. A token is valid for five minutes, for joining; the SDK asks for a new one (`getToken`, which calls the same route with `$fetch`) when it reconnects, and an ended reading gets none.
5. **The call.** [`ReadingCall.client.vue`](app/components/ReadingCall.client.vue) is a client-only component: Nuxt renders it in the browser alone, so `@purpleume/rtc` never loads during server rendering. [`useReadingCall`](app/composables/useReadingCall.ts) keeps the SDK's `Room` in a `shallowRef` (Vue must not wrap it in a proxy) and bumps a counter on the room's events, so the computed values that read the room are recalculated.
6. **Counting the minutes.** purpleUMe sends `participant.joined` and `participant.left` for every connection, each with the time it happened (`created`) and the connection's `sid`; `participant.left` also has `durationSeconds`. The server keeps, for each `sid`, when it joined and when it left, and counts the seconds during which a `reader` connection and a `client` connection were both in the room. Two connections of the same person at once (a reconnect, a second tab) count once.
   - **Repeated deliveries.** An event id that was handled is skipped. Each event also only sets fields of its own connection that no other event sets, so applying one twice gives the same result.
   - **Order.** Deliveries are not ordered. A `participant.left` that arrives before its `participant.joined` gives the join time as `created` minus `durationSeconds`, until the `joined` arrives.
7. **The price.** The first 30 seconds together are free (time to check the picture and sound). From then on every started minute counts: 30 to 60 seconds is one minute, 61 to 120 two, and so on, never more than the minutes the client chose. All of this is in [`server/lib/billing.ts`](server/lib/billing.ts), with its tests.
8. **The end.** A reading ends when either side presses "End the reading", when its minutes are used up, when the room has been empty for two minutes, when nobody joined within an hour, or 30 minutes after the minutes it was bought for. When it ends, the server closes the room with `rooms.close` from `@purpleume/server`, which disconnects whoever is still in it. Nothing after the end counts.
9. **The charge.** Once every connection has left (or a minute after the end, if a `participant.left` is late), the server captures the minutes times the price, and Stripe releases the rest of the hold. With nothing to charge, it cancels the PaymentIntent and the whole hold is released. Only one instance can start the charge (a change of state in the store), the minutes are fixed the first time, and Stripe's idempotency key makes a retry after a network error safe.
10. **When the server does this.** The pages ask for the status every few seconds, and after answering, the server looks at the readings that are paid for (at most once every 10 seconds; `event.waitUntil` keeps that work alive after the answer on Vercel). On a server that keeps running (`npm start`, the container on Render) the Nitro plugin [`server/plugins/sweep.ts`](server/plugins/sweep.ts) also does it every 30 seconds. On Vercel, `GET /api/cron/sweep` covers the time when nobody has a page open: [`vercel.json`](vercel.json) has Vercel Cron call it once a day, which is what the Hobby plan allows; on the Pro plan, change the schedule to `* * * * *`. With `CRON_SECRET` set, the route accepts only `Authorization: Bearer <CRON_SECRET>`.
11. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.

## Webhooks

The minutes come from purpleUMe's webhook: **without it, nothing is counted and every reading is released without a charge.**

1. Deploy the application, so that it has a public `https://` address (on your computer, a tunnel: see Run it).
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

If the endpoint was down during a reading, purpleUMe retries for about a day, and the events are also in `GET /v1/events` for 30 days. A reading is charged at most a minute after it ends, so events that arrive later than that are not counted: see "Before you go live".

## Deploy it

1. Press the button above. It asks for `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE`, `STRIPE_SECRET_KEY` (start with the `sk_test_...` key) and `PRICE_PER_MINUTE`. Nuxt builds for Vercel by itself there.
2. Add purpleUMe's webhook as described in [Webhooks](#webhooks).
3. In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `payment_intent.amount_capturable_updated` and `checkout.session.expired`. Add its signing secret as `STRIPE_WEBHOOK_SECRET`, and `CRON_SECRET` (16 or more random characters). Deploy again.

On Render, create a Blueprint from [`render.yaml`](render.yaml): it builds the [`Dockerfile`](Dockerfile), and asks for the values. Add the two webhooks with the Render address. Without Upstash, readings live in the memory of the one instance and are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

The settings are read under the names in [`.env.example`](.env.example). Nuxt's own names for the same runtime config (`NUXT_PURPLEUME_API_SECRET`, `NUXT_STRIPE_SECRET_KEY`, ...) work as well.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the reader's passcode with your real sign-in, and give clients an account or e-mail them a link to their reading: here a reading opens only in the browser it was started in. For several readers, give each their own identity and list of clients.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Holds.** A hold on a card lasts about seven days, and some cards and banks show it to the client as a charge until it is released. Say so on your page. A reading here ends at most 30 minutes after its minutes, well within that.
- **Your terms.** Decide your rules for the free first seconds, for a reading the reader ends early, for a connection that fails, and for refunds, and write them in your terms. Refund from the Stripe dashboard.
- **Late webhooks.** The charge is decided at most a minute after the end, from the events that arrived by then. If your endpoint was down, compare with `GET /v1/events` and correct by hand, or wait longer before charging (`SETTLE_WAIT_MS` in [`server/lib/billing.ts`](server/lib/billing.ts)).
- **The minimum charge.** Stripe has a [minimum amount](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts) per charge (50 cents in USD). Set `PRICE_PER_MINUTE` at or above it, or charge a minimum of more than one minute.
- **Receipts and records.** Turn on Stripe's e-mail receipts, and keep readings in your own database for as long as your accounting requires. Here, readings in Redis expire after 60 days.
- **Readings and the law.** Where you offer fortune telling or similar readings for money, consumer-protection rules can apply (for example, about prices shown in advance and about vulnerable clients). Check them for the places you serve.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid reading continues with sound only. The page shows a notice meanwhile. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also readings that were paid for.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform's `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secrets.** Keep `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY` and the others in the private runtime config. Do not put them under `runtimeConfig.public` or give them a name that starts with `NUXT_PUBLIC_`: Nuxt sends those values to the page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY`, `Set PRICE_PER_MINUTE` or `Set CONSULTANT_PASSCODE` | Add it to `.env` and restart, or to the project's environment variables and deploy again |
| `Add an Upstash Redis database` | On Vercel, readings need Redis: add Upstash under Storage in the project, and deploy again |
| `The reader is not available right now` | Open `/reader`, sign in and tick "Available". The reader counts as away 30 seconds after the page is closed |
| The reading stays "Waiting for Stripe to confirm the hold" | The Stripe webhook did not arrive. On your computer, check that `stripe listen` is running with the two events and that `STRIPE_WEBHOOK_SECRET` is the secret it printed |
| "Together" stays at 0:00 in a call | purpleUMe's webhook does not arrive. Check the endpoint's deliveries in the dashboard, the tunnel, and `PURPLEUME_WEBHOOK_SECRET` |
| A webhook answers 400 | The signing secret does not match the endpoint, or something between the sender and the application changed the body |
| `This reading does not exist, or it was started in another browser` | Open the reading page in the browser you paid in |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the rules: the time together from joined and left events in any order and repeated, reconnects, the free seconds, rounding up and the cap, when a reading ends and when it is charged; both webhooks with signed deliveries (purpleUMe's signed with `signWebhook` from `@purpleume/server`, Stripe's with Stripe's test helper), and charging once when two sweeps run at once. [`test/api.test.ts`](test/api.test.ts) then builds the application and goes through a whole reading over HTTP: the reader's sign-in, a manual-capture Checkout Session, the signed Stripe webhook, both tokens, the participant webhooks, the cron sweep and the capture. Its Stripe is the stand-in in [`test/fake-stripe.ts`](test/fake-stripe.ts), so nothing leaves your computer. `npm run typecheck` checks the types.

To try the Stripe requests without a Stripe account, run [stripe-mock](https://github.com/stripe/stripe-mock) (`go install github.com/stripe/stripe-mock@v0.207.0`, then `stripe-mock`), set `STRIPE_SECRET_KEY=sk_test_123` and `STRIPE_API_BASE=http://127.0.0.1:12111`, and start the application. Checkout Sessions, captures and cancellations then go to stripe-mock. It answers with fixed examples, so the Checkout address it gives is not a page you can pay on, and the Stripe webhook has to be sent by your test.

More: [documentation](https://purpleume.com/docs/), [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [Stripe: place a hold on a payment method](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), [Stripe webhooks](https://docs.stripe.com/webhooks).
