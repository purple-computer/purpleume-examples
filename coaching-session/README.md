# Paid coaching sessions with notes, in Next.js

A coach publishes time slots, a client books one and pays with Stripe Checkout, and the two meet in a one-to-one video call that opens a few minutes before the slot and closes when it ends. Either side can share a screen to go through a document or a plan. During and after the call the coach keeps private notes and writes a summary that the client reads on their booking page once the session is over. purpleUMe's participant webhooks record when each side arrived and left, so the coach's page shows the time spent together and marks a no-show. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc).

Payments use Stripe Checkout in test mode only. Real payments have not been tested; test thoroughly before using it in production.

<details>
<summary>日本語</summary>

支払いは Stripe Checkout のテストモードでのみ試しています。本物の支払いは試していないので、本番で使う前に十分に確かめてください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these sessions a month during the beta** (two people, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=coaching-session&project-name=coaching-session&repository-name=coaching-session&env=PURPLEUME_API_SECRET,COACH_PASSCODE,STRIPE_SECRET_KEY&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20coach%2C%20and%20your%20Stripe%20test%20secret%20key%20(sk_test_...)&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fcoaching-session%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for slots, bookings, notes and attendance, and asks for three values. After the first deployment, add the two webhooks as described in [Deploy it](#deploy-it). [`render.yaml`](render.yaml) deploys the same app to Render.

| File | What it does |
| --- | --- |
| [`app/page.tsx`](app/page.tsx) | The client's page: free slots in the visitor's time zone, and booking one |
| [`app/coach/page.tsx`](app/coach/page.tsx) | The coach's page: sign-in, publishing slots, the bookings |
| [`app/call.tsx`](app/call.tsx) | Client Component for both sides: the booking's status, a countdown, the call with screen share, the attendance (coach) and the summary (client) |
| [`app/coach/booking/[id]/notes.tsx`](app/coach/booking/[id]/notes.tsx), [`actions.ts`](app/coach/booking/[id]/actions.ts) | The coach's notes, saved as they type through a Server Action |
| [`app/api/bookings/route.ts`](app/api/bookings/route.ts) | Holds the slot and creates the Stripe Checkout Session |
| [`app/api/webhooks/stripe/route.ts`](app/api/webhooks/stripe/route.ts), [`lib/stripe.ts`](lib/stripe.ts) | The Stripe webhook: the only place where a booking becomes paid |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/purpleume-webhook.ts`](lib/purpleume-webhook.ts), [`lib/attendance.ts`](lib/attendance.ts) | purpleUMe's webhook: arrivals and departures, the time together and no-shows |
| [`app/api/bookings/[id]/token/route.ts`](app/api/bookings/[id]/token/route.ts), [`lib/rules.ts`](lib/rules.ts), [`lib/server.ts`](lib/server.ts) | Tokens: only for a paid booking, only during its time |
| [`lib/close-rooms.ts`](lib/close-rooms.ts), [`app/api/cron/close-rooms/route.ts`](app/api/cron/close-rooms/route.ts) | Closes the room when the slot ends |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | Slots, bookings, notes and attendance: in memory on your computer, in Redis when it is deployed |

## Run it

You need Node.js 20.9 or later, a purpleUMe account, a Stripe account and the [Stripe CLI](https://docs.stripe.com/stripe-cli). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/coaching-session
   npm install
   cp .env.example .env.local
   ```

4. In `.env.local`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `COACH_PASSCODE`.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to 127.0.0.1:3000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env.local` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Optional, for the attendance: set up purpleUMe's webhook as described in [Attendance](#attendance).
7. Start the application:

   ```sh
   npm run dev
   ```

8. Open http://localhost:3000/coach, sign in with the passcode, and publish a slot that starts in a few minutes.
9. Open http://localhost:3000 in a private window, book the slot, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the booking page, which says "Paid" as soon as the webhook arrives (`stripe listen` shows it).
10. From five minutes before the start, press Join on the booking page and on the coach's page (Open next to the booking). Press Share screen on either side to show a window or a tab. On the coach's page, type in the notes; they are saved a second after you stop typing. At the end of the slot the call ends for both, and the client's page shows the summary.

Use headphones or mute the speakers, or the windows will feed back. On your computer everything is kept in memory, so it is gone when the server restarts.

## How it works

1. **Slots.** The coach signs in with the passcode (a mock sign-in: a cookie signed with the passcode) and publishes slots of 15 to 120 minutes with a price. Slots cannot overlap. Times are stored in UTC and every page shows them in the visitor's own time zone, with its name.
2. **Booking.** When a client books, the server holds the slot for them and creates a Stripe Checkout Session with the booking id in its metadata. The Session expires after 30 minutes and the hold lasts a minute longer, so two people can never pay for the same slot. The client gets a random id in a cookie; the booking page opens only in that browser.
3. **Payment.** Stripe sends the client back to the booking page, but that only shows the status: anyone could open that address. The booking becomes paid only when the webhook `checkout.session.completed` arrives with `payment_status: paid`, its signature verified on the raw body, for the Checkout Session the server created for that booking. `checkout.session.expired` frees the slot again. A delivery that arrives twice is applied once (the event id is remembered for a week).
4. **Tokens.** The booking is the permission: the server gives a token only to the booking's client (by the cookie) or the signed-in coach, only for a paid booking, and only from five minutes before the start until the end. The server decides the room (`coaching-<booking id>`) and the identity (`coach` or `client`); the browser sends neither. The grants allow camera, microphone and screen, at up to 720p. A token is valid for ten minutes, and never past the end of the slot. The SDK asks for a new token (`getToken`) when it has to reconnect, and the server checks the booking again then.
5. **Screen share.** `publishScreen` asks the browser for a screen, a window or a tab, and must run in the click. A shared screen, from either side, is shown large above the cameras. Stopping it from the browser's own bar unpublishes it.
6. **Notes.** The coach's page has two fields: private notes and a summary for the client. Each is saved through a Server Action a second after typing stops, and when the field loses focus. The Server Action checks the coach's cookie itself, since anyone can call it. The client's status view never contains the private notes; it contains the summary only once the slot has ended.
7. **Attendance.** purpleUMe sends `participant.joined` and `participant.left` for each booking room to `/api/webhooks/purpleume`. The signature is verified on the raw body with `verifyWebhookRequest`, each event id is applied once, and the room name leads back to the booking. The coach's page shows when each side joined and left, the minutes each spent in the room, the minutes together, and "No-show" for a side that has not joined ten minutes after the start (or "Late" when it joined after that). Arrivals and departures are paired by connection, so a reconnect is counted once and deliveries that arrive late or out of order change nothing.
8. **The end.** At the end of the slot each page leaves the call by itself, and the server closes the room with `rooms.close`, which disconnects whoever is still in it. The server does this after answering any request (at most once every 30 seconds; the booking pages ask every 20 seconds), and from `GET /api/cron/close-rooms`. [`vercel.json`](vercel.json) has Vercel Cron call it once a day, which is what the Hobby plan allows; on the Pro plan, change the schedule to `*/5 * * * *`. On Render, add a Cron Job that calls it. With `CRON_SECRET` set, the endpoint accepts only `Authorization: Bearer <CRON_SECRET>`.
9. **Limits.** Every endpoint counts requests per client and per IP address. The coach's sign-in allows 10 tries per IP address in 10 minutes.

## Attendance

1. Deploy the app, or start a tunnel to port 3000, for example `cloudflared tunnel --url http://localhost:3000`.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Put its signing secret (`whsec_...`) in `.env.local` (or the host's settings) as `PURPLEUME_WEBHOOK_SECRET`.

Without it the calls, notes and summary work, and the coach's page shows "Not here yet" and later "No-show" for both sides.

## Deploy it

### Vercel

1. Press the button above. It asks for `PURPLEUME_API_SECRET`, `COACH_PASSCODE` and `STRIPE_SECRET_KEY` (start with the `sk_test_...` key).
2. In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `checkout.session.completed` and `checkout.session.expired`. Add its signing secret to the project's environment variables as `STRIPE_WEBHOOK_SECRET`.
3. Add the purpleUMe webhook as described in [Attendance](#attendance), and `CRON_SECRET` (16 or more random characters). Deploy again.

Until the Stripe webhook is set up, clients can pay but their bookings stay "waiting for Stripe".

### Render

In the Render dashboard, choose New, Blueprint, pick your copy of this repository and set the Blueprint path to `coaching-session/render.yaml`. Fill in the values it asks for, then add the two webhooks as above with the Render address. Without `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` everything is kept in the service's memory and is lost when it restarts, so create a database on [upstash.com](https://upstash.com/) for anything beyond a first try.

## Before you go live

This example shows the mechanics. Before you take real payments:

- **Sign-in.** Replace the coach's passcode with your real sign-in, and give each coach their own slots. Give clients an account, or e-mail them a link to their booking: here a booking opens only in the browser it was made in.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret.
- **Refunds and no-shows.** Decide how late is a no-show, whether a dropped connection extends the session, and when you refund, and write it in your terms. The attendance gives you a record to apply those rules to. This example has no cancellation or refund flow; refund from the Stripe dashboard. If the log ever shows `paid_for_taken_slot`, refund that payment.
- **Notes.** Private notes about clients are personal data. Keep them in your own database, with access for the coach only, for as long as your rules say. Here, everything in Redis expires 30 days after the slot. Keep private notes out of anything the client can load, including e-mails.
- **Closing rooms on time.** On Vercel's Hobby plan the cron job runs once a day. If you need rooms closed on time even when nobody is on the page, use a schedule of a few minutes.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new calls are refused and open ones are closed, also sessions that were paid for: set it high enough for your booked hours.
- **IP addresses.** On Vercel the visitor's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secrets.** Do not give `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY` or the others a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY` or `Set COACH_PASSCODE` | Add it to `.env.local` and restart, or to the project's environment variables and deploy again |
| `Add an Upstash Redis database` | On Vercel, the data needs Redis: add Upstash under Storage in the project, and deploy again |
| The booking stays "Waiting for Stripe to confirm the payment" | The Stripe webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The attendance stays "Not here yet" while both are in the call | purpleUMe's webhook does not arrive or is refused. Check `PURPLEUME_WEBHOOK_SECRET` and the endpoint's deliveries in the purpleUMe dashboard |
| A webhook answers 400 | The signing secret does not match the endpoint, or something on the way changed the body |
| `This booking does not exist, or it was made in another browser` | Open the booking page in the browser you booked in |
| Join is greyed out | It opens five minutes before the start. Check the computer's clock and time zone |
| `Not saved: Sign in as the coach again.` | The coach's sign-in expired after 12 hours. Sign in again on `/coach`; what you typed is still in the field |
| Share screen does nothing | The browser has no screen capture (most phones), or the picker was closed |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the booking rules (holding a slot, the token's time window and lifetime, closing ended rooms), the Stripe webhook (signed with Stripe's test helper: payment, repeats, wrong signatures), purpleUMe's webhook (signed with `signWebhook`: wrong or old signatures, repeats, other rooms), the attendance (reconnects, deliveries out of order, no-shows) and the notes (the client never gets the private notes, and the summary only after the end). No request goes to purpleUMe or Stripe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/), [Stripe Checkout](https://docs.stripe.com/payments/checkout), [Stripe webhooks](https://docs.stripe.com/webhooks).
