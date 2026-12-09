# Bill per minute of video with Stripe usage-based billing

Your customers pay you for the time their users spend in calls. Each `participant.left` webhook from purpleUMe already says how long that participant stayed (`durationSeconds`). A small Node.js service turns it into one Stripe meter event for the customer who owns the room, with the purpleUMe event id as Stripe's identifier, so a retried delivery or a catch-up run never bills a stay twice. The Stripe invoice then follows real usage.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. What you charge your customers is up to you. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=stripe-metered&project-name=stripe-metered&repository-name=stripe-metered&env=PURPLEUME_API_SECRET,PURPLEUME_WEBHOOK_SECRET,STRIPE_SECRET_KEY,ACCOUNTS,MEMBER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20the%20signing%20secret%20of%20your%20webhook%20endpoint%20(whsec_...)%2C%20a%20Stripe%20test%20key%20(sk_test_...)%2C%20account%3Dcus_...%20pairs%20and%20a%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fstripe-metered%23run-it)

The button copies this folder to your GitHub account and asks for five values (see [Run it](#run-it)). If you have not added the webhook endpoint yet, put any placeholder in `PURPLEUME_WEBHOOK_SECRET` and replace it once the dashboard shows the real one. On Vercel, the page in `public/` is a static file and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`lib/billing.js`](lib/billing.js) | Room names `<account>:<call>`, the meter event for a `participant.left` (seconds, or minutes rounded up), `reportStay`, and the subscription check |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: checks the signature on the raw body and reports each `participant.left` to Stripe; a Stripe outage answers 500 so purpleUMe retries |
| [`api/token.js`](api/token.js) | `POST /api/token`: the member passcode, then a token for `<account>:<call>` only if that account has an active or trialing Stripe subscription |
| [`scripts/catch-up.mjs`](scripts/catch-up.mjs) | `npm run catch-up`: reports the `participant.left` events of `GET /v1/events` that the webhook missed |
| [`scripts/setup-stripe.mjs`](scripts/setup-stripe.mjs) | `npm run setup-stripe`: in test mode, the billing meter, a product with a metered price, and a test customer with a subscription |
| [`lib/config.js`](lib/config.js) | The settings, the purpleUMe and Stripe clients (`STRIPE_API_BASE` for a local fake) |
| [`public/index.html`](public/index.html) | The call page: account, call, name and passcode, then the call |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later, a purpleUMe account and a Stripe account (test mode is enough).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/stripe-metered
   npm install
   cp .env.example .env
   ```

3. Put the purpleUMe secret in `.env` as `PURPLEUME_API_SECRET`, your Stripe test key (`sk_test_...`) as `STRIPE_SECRET_KEY`, and choose a `MEMBER_PASSCODE` of at least 12 characters.
4. Create the Stripe side in test mode. The argument is your price per minute in cents (here 1 cent):

   ```sh
   npm run setup-stripe -- 1
   ```

   It creates a billing meter that sums `value` per customer, a product with a monthly metered price on that meter, and a customer **Acme (test)** with a subscription. It prints a line such as `ACCOUNTS=acme=cus_...`: put it in `.env`.
5. The webhook needs a public address: deploy the folder (or run a tunnel to port 3000), add `https://<your-host>/api/webhook` as an endpoint in the purpleUMe dashboard with the event `participant.left`, and put the `whsec_...` it shows in `.env` as `PURPLEUME_WEBHOOK_SECRET`. Then start the server:

   ```sh
   npm run dev
   ```

6. Open the page in two windows, join the call `standup` of the account `acme` from both, talk for a minute and leave. In the Stripe dashboard, open **Billing > Meters > Video call time**: the seconds of both stays appear for Acme (test), and the subscription's upcoming invoice shows them priced.

### On Railway

Create a service from your copy of this repository and set its root directory to `stripe-metered`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set the five values of `.env` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. `npm run catch-up` also works as a Railway cron job with the same variables.

## How it works

1. **Rooms belong to accounts.** The server names each room `<account>:<call>`, and `ACCOUNTS` maps each account to its Stripe customer id (in your application, a column of your accounts table). The page never picks the room name itself, so it cannot bill someone else.
2. **Only paying accounts get tokens.** `POST /api/token` checks the passcode, then asks Stripe for the account's subscriptions (cached for a minute) and answers 402 unless one is `active` or `trialing`. The token's identity is new for each call; a seat (an HMAC of it) lets a reconnect keep it.
3. **One stay, one event.** When someone leaves, purpleUMe posts `participant.left` with `durationSeconds`, whatever the reason (`left`, `kicked`, `timeout`, `room_closed`, ...). The function reads the body as bytes and checks it with `verifyWebhookRequest`. Because the event holds the whole stay, the order of deliveries does not matter and nothing has to be stored between joining and leaving.
4. **The meter event.** `reportStay` sends `stripe.billing.meterEvents.create({ event_name, identifier, timestamp, payload: { stripe_customer_id, value } })`. `identifier` is the purpleUMe event id and `timestamp` is when the participant left. Stripe refuses a second event with the same identifier, for at least 24 hours.
5. **Errors.** A Stripe 4xx (unknown customer, an identifier already used, a timestamp more than 35 days old) is logged with the event id and answered 200: retrying would not change it. A network failure or a Stripe 5xx answers 500, and purpleUMe retries the delivery with the same id.
6. **Seconds or minutes.** With `METER_UNIT=seconds` (the default) the value is the seconds of the stay and the price is per second, so the invoice rounds once, on the monthly total. With `METER_UNIT=minutes` each stay is rounded up to whole minutes before it is sent, which bills more for many short joins.
7. **Catching up.** If the endpoint was down or disabled, purpleUMe does not queue the events for later. `npm run catch-up -- 2026-12-09T08:00:00Z` reads `participant.left` from `GET /v1/events` since that time and reports each one; events the webhook already reported are refused by Stripe as duplicates, so it is safe to run over an overlap.

## Before you go live

- **Decide the rounding** before the first invoice, and write it in your terms: per second summed over the month, or per stay rounded up to the minute.
- **Catch up within a day.** Stripe keeps identifiers for at least 24 hours. Run `npm run catch-up` soon after an outage (or every hour from a cron job); for older gaps, keep your own table of reported event ids and check it first.
- **Who is billed.** Every participant's time is billed to the room's account, including people your customer invited. If some identities should not count (your support staff, a bot), skip them in `meterEventFor`.
- **Your sign-in.** The passcode stands in for your accounts. Take the account from the signed-in user's session in `api/token.js`, not from the request body.
- **Stripe live mode.** Create the meter, the price and the subscriptions in the Stripe dashboard (or with your own provisioning), and keep `sk_live_...` only in the host's secret settings. `npm run setup-stripe` refuses a live key.
- **Your own costs.** purpleUMe bills you for participant minutes of every room in the project. Set a spending limit in the dashboard, and compare your customers' monthly totals with the usage page.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ... on the server` | Add the value to `.env` or to the project's environment variables, and restart |
| `ACCOUNTS: "..." is not account=cus_...` | Write pairs such as `acme=cus_P2xY...,globex=cus_Q7...`; account names are 2 to 20 lowercase letters or digits |
| `member passcode required` | The passcode is wrong. Type it again |
| `this account has no active subscription` | The customer has no `active` or `trialing` subscription in this Stripe mode (test or live) |
| `the subscription could not be checked` | Stripe did not answer, or the key is wrong. Check `STRIPE_SECRET_KEY` |
| Nothing on the Stripe meter | Check the endpoint's recent deliveries in the purpleUMe dashboard. `400 invalid signature` means `PURPLEUME_WEBHOOK_SECRET` is not that endpoint's secret |
| `meter_event_refused` in the log | Stripe refused the event: its message says why (a customer of the other mode, an unknown `event_name`, a duplicate). Duplicates are expected after a retry or a catch-up |
| `npm run setup-stripe` says to use a test-mode key | It only runs with `sk_test_...` |
| `connection_failed` or a long wait on the call page | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests against a local fake of the Stripe API over real HTTP (the Stripe library talks to it through `STRIPE_API_BASE`): room names and accounts, seconds and minutes, the passcode before any Stripe call, 402 for an account without a subscription, the token's room, grants and seat, a bad signature refused, one `participant.left` sent as one meter event with the event id as identifier and the right form fields, a repeat not sent again, a Stripe refusal answered 200, a Stripe outage answered 500 and the retry sent, the catch-up script, a catch-up over reported events billing nothing twice, and the setup script's meter, price and subscription. No request goes to purpleUMe or Stripe.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
