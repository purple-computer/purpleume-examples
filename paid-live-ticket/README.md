# Ticketed paid live stream

A performer sells tickets to a live show. A buyer pays with Stripe Checkout and gets a ticket link; only after Stripe confirms the payment does the server mint a view-only token for the show's room. The performer goes live from the browser or from OBS over WHIP. A ticket plays on one device at a time, and a refunded ticket's viewer is removed from the room.

**Status:** This example has not yet been tested on Vercel, Render and Upstash. It runs locally as described below. If you hit a problem, please open an issue.

Payments use Stripe Checkout in test mode only. Real payments have not been tested; test thoroughly before using it in production.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Render・Upstash での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

支払いは Stripe Checkout のテストモードでのみ試しています。本物の支払いは試していないので、本番で使う前に十分に確かめてください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a show to 24 ticket holders during the beta** (25 people, the performer's video moderated); after the beta, the free allowance alone covers about 20 hours. On the Free plan, a room holds 10 people (9 tickets and the performer), and moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card: that many hours of shows. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=paid-live-ticket&project-name=paid-live-ticket&repository-name=paid-live-ticket&env=PURPLEUME_API_SECRET,HOST_PASSCODE,STRIPE_SECRET_KEY,TICKET_PRICE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20performer%2C%20your%20Stripe%20test%20secret%20key%20(sk_test_...)%20and%20the%20ticket%20price%20in%20cents&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fpaid-live-ticket%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the tickets, and asks for four values. After the first deployment, add the Stripe webhook as described in [Deploy it](#deploy-it). On Render, use [`render.yaml`](render.yaml) as a Blueprint.

| File | What it does |
| --- | --- |
| [`app/page.tsx`](app/page.tsx), [`app/buy-button.tsx`](app/buy-button.tsx) | The event page: date, price and Buy ticket |
| [`app/api/checkout/route.ts`](app/api/checkout/route.ts) | Holds a seat with a pending ticket and creates the Stripe Checkout Session |
| [`app/api/webhooks/stripe/route.ts`](app/api/webhooks/stripe/route.ts), [`lib/stripe.ts`](lib/stripe.ts) | The Stripe webhook: the only place where a ticket becomes paid, and where a refund removes the viewer |
| [`app/ticket/[id]/ticket.tsx`](app/ticket/[id]/ticket.tsx) | The ticket page: waits for the payment, then plays the show with `@purpleume/rtc` |
| [`app/api/tickets/[id]/token/route.ts`](app/api/tickets/[id]/token/route.ts), [`lib/server.ts`](lib/server.ts) | Tokens: view-only, for a paid ticket while the doors are open |
| [`app/host/console.tsx`](app/host/console.tsx) | The performer's page: sign-in, go live with the camera, OBS settings, tickets sold |
| [`lib/event.ts`](lib/event.ts) | The show from the environment: title, price, start, room, number of tickets |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | Tickets: in memory on your computer, in Redis when it is deployed |

## Run it

You need Node.js 20.9 or later, a purpleUMe account, a Stripe account and the [Stripe CLI](https://docs.stripe.com/stripe-cli). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/apikeys), with test mode on, copy the secret key (`sk_test_...`).
3. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/paid-live-ticket
   npm install
   cp .env.example .env.local
   ```

4. In `.env.local`, set `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY`, and a passcode of 12 or more characters as `HOST_PASSCODE`. Leave `EVENT_STARTS_AT` empty for now: the doors are then always open.
5. Forward Stripe's webhooks to your computer. In a second terminal:

   ```sh
   stripe login
   stripe listen --events checkout.session.completed,checkout.session.expired,charge.refunded --forward-to 127.0.0.1:3000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env.local` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Start the application:

   ```sh
   npm run dev
   ```

7. Open http://localhost:3000/host, sign in with the passcode, and press **Go live with camera**.
8. Open http://localhost:3000 in a private window, press **Buy ticket**, and pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back to the ticket page, which says "Your ticket is ready" as soon as the webhook arrives (`stripe listen` shows it). Press **Watch**.
9. Open the same ticket link in another browser and press Watch: the first one stops with "This ticket started playing on another device".
10. Refund the payment in the Stripe dashboard (Payments, the payment, Refund). The viewer is removed from the room and the ticket page says it was refunded.

Use headphones or mute the speakers, or the windows will feed back. On your computer tickets are kept in memory, so they are gone when the server restarts.

To broadcast from OBS instead, press **Broadcast from OBS** on the performer's page and enter the server and the token in OBS (Settings, Stream, service WHIP). Use H.264 with the baseline profile and Opus; see [WHIP ingest](https://purpleume.com/docs/whip/).

## How it works

1. **The show.** One show, from the environment: `EVENT_TITLE`, `TICKET_PRICE` (in cents), `EVENT_STARTS_AT`, `EVENT_HOURS`, `EVENT_ROOM` and `TICKETS_MAX`.
2. **Buying.** Buy ticket asks the server for a Checkout Session. The server first holds a seat with a new pending ticket (Redis counts paid and held tickets and adds the new one in one step, so the last seat cannot be sold twice), then creates the Session with the ticket id in its metadata. The Session expires after 30 minutes and the hold lasts 5 minutes longer.
3. **Payment.** Stripe sends the buyer back to `/ticket/<id>`, but that page only shows the status: anyone could open that address before paying. The ticket becomes paid only when the webhook `checkout.session.completed` arrives with `payment_status: paid`, its signature verified on the raw body, for the Checkout Session the server created for that ticket. `checkout.session.expired` frees the seat. A delivery that arrives twice is applied once (the event id is remembered for a week), and other event types are accepted and ignored.
4. **The ticket link.** The ticket id is a random UUID: the link is the ticket, so the buyer can open it on the device they watch on. The identity in the room is a second random value (`viewer-...`), because everyone in the room can see identities.
5. **Tokens.** The server mints a token only for a paid ticket, and only from 30 minutes before the start until the end of the show. The token is view-only (`publish: false`, no sources), for the show's room and the ticket's identity; the browser sends neither. It is valid for ten minutes, never past the end of the show. The SDK asks for a new token (`getToken`) when it reconnects, so the server checks the ticket again.
6. **One device per ticket.** Every device that plays a ticket joins with the same identity. A second join with an identity that is already in the room replaces the first, which is disconnected with the reason `replaced`.
7. **Refunds.** On `charge.refunded` with the whole amount refunded, the ticket becomes refunded and the server removes its viewer with `participants.remove(room, identity, { ban: true })` from `@purpleume/server`. The ban keeps the identity out until its tokens expire, and the token route refuses the ticket from then on. If the removal fails, the webhook answers 500 and Stripe delivers the event again.
8. **The performer.** The performer signs in with the passcode (a stand-in sign-in: a signed cookie) and goes live with the camera, as `host`, or from OBS with a WHIP token, as `studio`. Both are moderated: when purpleUMe flags the video, the SDK blurs it or replaces it with black for the viewers, and the page says so.
9. **Limits.** The checkout, ticket and token endpoints count requests per IP address and per ticket. The performer's sign-in allows 10 tries per IP address in 10 minutes.

## Deploy it

1. Press the button above. It asks for `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `STRIPE_SECRET_KEY` (start with the `sk_test_...` key) and `TICKET_PRICE`. Add `EVENT_TITLE`, `EVENT_STARTS_AT` and `TICKETS_MAX` in the project's environment variables.
2. In the Stripe dashboard (test mode), under Developers, Webhooks, add an endpoint with the address `https://<your host>/api/webhooks/stripe` and the events `checkout.session.completed`, `checkout.session.expired` and `charge.refunded`.
3. Add the endpoint's signing secret (`whsec_...`) to the project's environment variables as `STRIPE_WEBHOOK_SECRET`. Deploy again.

Until the webhook is set up, buyers can pay but their tickets stay "Confirming your payment".

## Before you go live

This example shows the mechanics. Before you sell real tickets:

- **Sign-in.** Replace the performer's passcode with your real sign-in. Here the ticket link is the ticket; with buyer accounts, tie the ticket to the account and check the sign-in in the token route as well.
- **Room size.** Set `TICKETS_MAX` to one less than the room holds on your plan (Free 10, Pro 25, Business 100), or two less if you might broadcast from the browser and OBS at once.
- **Stripe live mode.** Switch to the live secret key and add a live webhook endpoint with its own signing secret. Complete your Stripe account's activation first.
- **Refund rules.** Write down when buyers get their money back, and say so on the event page. Refund from the Stripe dashboard; the webhook does the rest.
- **Receipts and records.** Turn on Stripe's e-mail receipts so that buyers also get their ticket link by e-mail (add it to the receipt, or send your own e-mail from the webhook). Here, tickets in Redis expire 180 days after they were made.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the show goes on with video unchecked; with `closed`, the server holds the video back until moderation resumes, and ticket holders get sound only. Choose which they should get, or move to a paid plan.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard. Once it is reached, new joins are refused and open rooms are closed, also a show that people paid for: set it high enough for your shows.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secrets.** Do not give `PURPLEUME_API_SECRET`, `STRIPE_SECRET_KEY` or the others a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET`, `Set STRIPE_SECRET_KEY`, `Set HOST_PASSCODE` or `Set TICKET_PRICE` | Add it to `.env.local` and restart, or to the project's environment variables and deploy again |
| `Add an Upstash Redis database` | On Vercel, tickets need Redis: add Upstash under Storage in the project, and deploy again |
| The ticket stays "Confirming your payment" | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the application changed the body |
| `sold out` | `TICKETS_MAX` tickets are paid or held in checkout. Held seats come back when the Checkout Session expires |
| `the doors are not open yet` | Viewers can join from 30 minutes before `EVENT_STARTS_AT`. Check the time zone in the value (`Z` is UTC) |
| "This ticket started playing on another device" | The same ticket link was opened elsewhere. Press Watch to play it here instead |
| "Waiting for the performer to go live" | Go live on the performer's page, or start streaming in OBS |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser (performer's page) |
| No sound for the viewer | The browser blocked sound until the viewer clicks: press "Tap to play sound" |
| `reached its monthly spending limit` | Raise the spending limit in the purpleUMe dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the ticket rules: payment only from a verified webhook (signed with Stripe's test helper), repeated deliveries, expired checkouts, refunds removing the viewer (and the retry when removing fails), the seat count, the Checkout Session's metadata, and the tokens: refused for an unpaid or refunded ticket and outside the doors, view-only for a paid one.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [WHIP ingest](https://purpleume.com/docs/whip/), [moderation](https://purpleume.com/docs/moderation/), [Stripe Checkout](https://docs.stripe.com/payments/checkout), [Stripe webhooks](https://docs.stripe.com/webhooks).
