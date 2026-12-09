# Paid video consultations (Nuxt)

The [paid-consultation](../paid-consultation/) example written as a Nuxt application. A consultant publishes time slots, a client books one and pays with Stripe Checkout, and the two meet in a one-to-one video call that opens a few minutes before the slot and closes when it ends. purpleUMe checks both videos and blurs or hides what it flags.

**Status:** This example has not yet been tested on Vercel, Upstash or Render, nor with Stripe's own servers: the calls were tested with a stand-in for the Stripe API and locally signed webhooks. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Upstash・Render での動作と、Stripe の本物のサーバーとのやり取りをまだ確かめていません。通話は、Stripe の API の代わりの偽物と、手元で署名した Webhook で確かめています。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=paid-consultation-nuxt&project-name=paid-consultation-nuxt&repository-name=paid-consultation-nuxt&env=PURPLEUME_API_SECRET,CONSULTANT_PASSCODE,STRIPE_SECRET_KEY&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20consultant%2C%20and%20your%20Stripe%20test%20secret%20key%20(sk_test_...)&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fpaid-consultation-nuxt%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for slots and bookings, and asks for three values. After the first deployment, add the Stripe webhook as described in [Deploy it](#deploy-it).

| File | What it does |
| --- | --- |
| [`app/pages/index.vue`](app/pages/index.vue) | The client's page: free slots, and booking one |
| [`app/pages/consultant/index.vue`](app/pages/consultant/index.vue), [`app/components/ConsultantSlots.vue`](app/components/ConsultantSlots.vue) | The consultant's page: sign-in, publishing slots, the bookings |
| [`app/components/Consultation.client.vue`](app/components/Consultation.client.vue), [`app/composables/useConsultation.ts`](app/composables/useConsultation.ts) | Both sides of a booking: its status, a countdown and the call, with `@purpleume/rtc`; rendered in the browser only |
| [`server/api/bookings/index.post.ts`](server/api/bookings/index.post.ts) | Holds the slot and creates the Stripe Checkout Session |
| [`server/api/webhooks/stripe.post.ts`](server/api/webhooks/stripe.post.ts), [`server/lib/stripe.ts`](server/lib/stripe.ts) | The Stripe webhook: the only place where a booking becomes paid |
| [`server/api/bookings/[id]/token.post.ts`](server/api/bookings/[id]/token.post.ts), [`server/lib/rules.ts`](server/lib/rules.ts) | Tokens: only for a paid booking, only during its time |
| [`server/lib/close-rooms.ts`](server/lib/close-rooms.ts), [`server/api/cron/close-rooms.get.ts`](server/api/cron/close-rooms.get.ts) | Closes the room when the slot ends |
| [`server/utils/consultation.ts`](server/utils/consultation.ts) | Shared by the routes: the private runtime config, the cookies, tokens, limits |
| [`server/lib/memory-store.ts`](server/lib/memory-store.ts), [`server/lib/redis-store.ts`](server/lib/redis-store.ts) | Slots and bookings: in memory in one server process, in Redis on Vercel |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Node.js server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later, a purpleUMe account, a Stripe account and the [Stripe CLI](https://docs.stripe.com/stripe-cli). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-consultation-nuxt
   npm install
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `CONSULTANT_PASSCODE`.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to 127.0.0.1:3000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Start the application:

   ```sh
   npm run dev
   ```

7. Open http://localhost:3000/consultant, sign in with the passcode, and publish a slot that starts in a few minutes.
8. Open http://localhost:3000 in a private window, book the slot, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the booking page, which says "Paid" as soon as the webhook arrives (`stripe listen` shows it).
9. From five minutes before the start, press Join on the booking page and on the consultant's page (Open next to the booking). At the end of the slot the call ends for both.

Use headphones or mute the speakers, or the windows will feed back. On your computer slots and bookings are kept in memory, so they are gone when the server restarts.

Stripe's other [test cards](https://docs.stripe.com/testing) show a declined payment or one that asks for 3D Secure.

## How it works

1. **Slots.** The consultant signs in with the passcode (a mock sign-in: a cookie signed with the passcode) and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap.
2. **Booking.** When a client books, the server holds the slot for them and creates a Stripe Checkout Session with the booking id in its metadata. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. The client gets a random id in a cookie; the booking page opens only in that browser.
3. **Payment.** Stripe sends the client back to the booking page, but that only shows the status: anyone could open that address. The booking becomes paid only when the webhook `checkout.session.completed` arrives with `payment_status: paid`, its signature verified on the raw body, for the Checkout Session the server created for that booking. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once (the event id is remembered for a week), and other event types are accepted and ignored.
4. **Tokens.** The server gives a token only for a paid booking, and only from five minutes before the start until the end. The server decides the room (a new one for each booking) and the identity (`consultant` or `client`); the browser sends neither. A token is valid for ten minutes, and never past the end of the slot, so nobody can come back into the room after the end with an old token. The SDK asks for a new token (`getToken`) when it has to reconnect.
5. **The end.** At the end of the slot each page leaves the call by itself, and the server closes the room with `rooms.close` from `@purpleume/server`, which disconnects whoever is still in it. The server does this in two ways:
   - **On requests.** After answering any request, the server closes the rooms of the consultations that have ended (at most once every 30 seconds), in `event.waitUntil`, so the answer does not wait for it. The booking pages ask for the status every 20 seconds, so while anyone is still on the page, the room is closed within about a minute of the end.
   - **From a cron job.** `GET /api/cron/close-rooms` does the same. [`nuxt.config.ts`](nuxt.config.ts) gives Nitro a Vercel Cron entry that calls it once a day, which is what the Hobby plan allows; on the Pro plan, change the schedule to `*/5 * * * *`. Any other scheduler can call it too (on Render, a Cron Job running `curl`). With `CRON_SECRET` set, the route accepts only `Authorization: Bearer <CRON_SECRET>`, which Vercel Cron sends; without it, anyone may call it, since it only closes rooms whose time is over.
6. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
7. **Limits.** Every route counts requests per client and per IP address. The consultant's sign-in allows 10 tries per IP address in 10 minutes.

The SDK's `Room` changes in place, so the composable keeps it in a `shallowRef` and counts its events in a `version` ref that the template reads; Vue never wraps the SDK's objects in proxies. `Consultation.client.vue` is a client-only component: the server renders the pages around it, and the camera code loads in the browser. The slot lists are fetched with `useFetch(..., { server: false })`, so that times are shown in the visitor's own time zone.

## Deploy it

- **Vercel.** Press the button above. It asks for `PURPLEUME_API_SECRET`, `CONSULTANT_PASSCODE` and `STRIPE_SECRET_KEY` (start with the `sk_test_...` key). Nuxt builds for Vercel by itself there, and each request can run in a new instance, so slots and bookings must be in Redis: the application refuses to book on Vercel without it.
- **Render, or any container host.** The [`Dockerfile`](Dockerfile) builds the Node.js server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. On Render: New > Blueprint, pick your copy of this repository, and set the Blueprint path to `paid-consultation-nuxt/render.yaml`. One instance keeps slots and bookings in memory, which a deploy clears; set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

Then, on either:

1. In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`.
2. Add the endpoint's signing secret (`whsec_...`) to the project's environment variables as `STRIPE_WEBHOOK_SECRET`. On Vercel, add `CRON_SECRET` too (16 or more random characters). Deploy again.

Until the webhook is set up, clients can pay but their bookings stay "waiting for Stripe".

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the consultant's passcode with your real sign-in (nuxt-auth-utils or your own). Give clients an account, or e-mail them a link to their booking: here a booking opens only in the browser it was made in.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refunds and no-shows.** Decide your rules for cancellations, refunds and people who do not come, and write them in your terms. This example has no cancellation or refund flow; refund from the Stripe dashboard. If the log ever shows `paid_for_taken_slot`, refund that payment.
- **Receipts and records.** Turn on Stripe's e-mail receipts, and keep bookings in your own database for as long as your accounting requires. Here, bookings in Redis expire 30 days after the slot.
- **Time zones.** Times are stored in UTC and shown in each visitor's own time zone. Say so on your pages, and send confirmations with the time zone written out.
- **Closing rooms on time.** On Vercel's Hobby plan the cron job runs once a day. If you need rooms closed on time even when nobody is on the page, use the Pro plan with a schedule of a few minutes, or another scheduler.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the call goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and a paid consultation continues with sound only. The page shows a notice meanwhile. Choose which your clients should get, or move to a paid plan, which has no monthly limit.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also consultations that were paid for: set it high enough for your booked hours.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform's `X-Forwarded-For`. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secrets.** The secrets are in the private part of `runtimeConfig` in [`nuxt.config.ts`](nuxt.config.ts), which only server code can read. Do not put them under `public`, and do not give them a name that starts with `NUXT_PUBLIC_`: Nuxt sends those values to the browser.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY` or `Set CONSULTANT_PASSCODE` | Add it to `.env` and restart, or to the project's environment variables and deploy again |
| `Add an Upstash Redis database` | On Vercel, slots and bookings need Redis: add Upstash under Storage in the project, and deploy again |
| The booking stays "Waiting for Stripe to confirm the payment" | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the application changed the body |
| `This booking does not exist, or it was made in another browser` | Open the booking page in the browser you booked in |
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

runs the tests of the booking rules: holding a slot, payment only from a verified webhook (signed with Stripe's test helper), repeated deliveries, the Checkout Session's parameters with a stand-in Stripe client, the token's time window and lifetime, closing ended rooms, the consultant's cookie, and the API routes over HTTP on a built copy of the application. They need no purpleUMe or Stripe account.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [Stripe Checkout](https://docs.stripe.com/payments/checkout), [Stripe webhooks](https://docs.stripe.com/webhooks).
