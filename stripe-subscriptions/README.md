# Live rooms for Stripe subscribers in Next.js

A community or a course runs a live room, and only paying members get in. Members subscribe with Stripe Checkout and manage the subscription in Stripe's customer portal. The app keeps each member's subscription status from Stripe's `customer.subscription.*` webhooks, and the token route mints a purpleUMe token only for a member whose subscription is `active` or `trialing`, with grants for the plan: the Member plan watches and raises a hand, the Speaker plan may also turn on the camera and microphone. When a subscription ends, the member is taken out of the room at once. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server), [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`stripe`](https://www.npmjs.com/package/stripe).

**On the Pro plan, the free allowance and the beta credit cover about 55 hours a month of a live session with 24 members during the beta** (25 people, 720p, video not moderated), and the free allowance alone about 27 hours after it. On the Free plan a room holds 10 people. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=stripe-subscriptions&project-name=stripe-subscriptions&repository-name=stripe-subscriptions&env=PURPLEUME_API_SECRET,HOST_PASSCODE,STRIPE_SECRET_KEY,STRIPE_PRICE_MEMBER,STRIPE_PRICE_SPEAKER&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host%2C%20your%20Stripe%20test%20secret%20key%20(sk_test_...)%20and%20the%20ids%20of%20two%20recurring%20prices%20(price_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the members, and asks for five values. After the first deployment, add the Stripe webhook as described in [Webhooks](#webhooks). [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: a member's token for the live room, only for an `active` or `trialing` subscription, with grants for the plan |
| [`app/api/webhooks/stripe/route.ts`](app/api/webhooks/stripe/route.ts), [`lib/stripe.ts`](lib/stripe.ts) | Stripe's `customer.subscription.created`, `.updated` and `.deleted`: the signature on the raw body, repeats, the status and plan, and removing a member whose access ended |
| [`app/api/checkout/route.ts`](app/api/checkout/route.ts), [`app/api/portal/route.ts`](app/api/portal/route.ts) | Checkout in subscription mode with the member id in the subscription's metadata; the customer portal |
| [`app/api/session/route.ts`](app/api/session/route.ts), [`app/api/me/route.ts`](app/api/me/route.ts) | The stand-in sign-in by email, and the member's subscription as the webhooks keep it |
| [`app/api/host/sign-in/route.ts`](app/api/host/sign-in/route.ts), [`app/api/host/token/route.ts`](app/api/host/token/route.ts) | The host's passcode, and their token with camera, microphone and screen |
| [`lib/members.ts`](lib/members.ts), [`lib/server.ts`](lib/server.ts) | Members, the statuses that open the room, the plan of a price, and `participants.remove` |
| [`app/page.tsx`](app/page.tsx) | Client Component: sign in, the two plans, **Manage billing**, and the way to the live room |
| [`app/live/page.tsx`](app/live/page.tsx), [`app/live/live.tsx`](app/live/live.tsx) | The live room for members: a check that sends non-members to the plans, then `RoomProvider`, the raised hand, and the camera on the Speaker plan |
| [`app/host/page.tsx`](app/host/page.tsx), [`app/stage.tsx`](app/stage.tsx) | The host's page with the raised hands; what both pages show |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later, a purpleUMe account, a Stripe account and the [Stripe CLI](https://docs.stripe.com/stripe-cli). Everything here uses Stripe's test mode: no real card is charged.

1. In the [purpleUMe dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In the [Stripe dashboard](https://dashboard.stripe.com/test/products), with test mode on, create a product with two recurring prices, for example $5 and $15 a month, and copy their ids (`price_...`). Copy the secret key (`sk_test_...`) from the API keys page.
3. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/stripe-subscriptions
   npm install
   cp .env.example .env.local
   ```

4. In `.env.local`, put the purpleUMe secret in `PURPLEUME_API_SECRET`, a passcode of 12 or more characters in `HOST_PASSCODE`, the Stripe secret key in `STRIPE_SECRET_KEY`, and the two price ids in `STRIPE_PRICE_MEMBER` and `STRIPE_PRICE_SPEAKER`.
5. In another terminal, forward Stripe's webhooks to your computer:

   ```sh
   stripe listen --events customer.subscription.created,customer.subscription.updated,customer.subscription.deleted --forward-to 127.0.0.1:3000/api/webhooks/stripe
   ```

   It prints a signing secret (`whsec_...`). Put it in `.env.local` as `STRIPE_WEBHOOK_SECRET`, and leave `stripe listen` running.
6. Start the application:

   ```sh
   npm run dev
   ```

7. Open http://localhost:3000/host, type the passcode and press **Go live**.
8. Open http://localhost:3000 in a private window, sign in with any email address, and press **Subscribe** under Speaker. Pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC. Stripe sends you back, and the page says the subscription is active as soon as the webhook arrives. Press **Go to the live room**: you see the host, and **Camera on** puts you on the host's screen. **Raise hand** shows on the host's page.
9. Press **Manage billing**, then cancel the subscription in the portal, choosing to cancel at once (or cancel it in the Stripe dashboard). The live page says the subscription has ended, and the member is out of the room.

Use headphones or mute the speakers, or the windows will feed back. On your computer the members are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `stripe-subscriptions/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the members can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **Members.** The stand-in sign-in keeps the member id, `member-<uuid>`, in a signed, HTTP-only cookie. The id is also the member's identity in the room.
2. **Subscribing.** `POST /api/checkout` creates a Checkout Session in `subscription` mode with the plan's price, and puts the member id in `subscription_data.metadata`, so every subscription event Stripe sends names the member. The page Stripe sends the member back to only shows the status; it grants nothing.
3. **The webhook keeps the status.** `POST /api/webhooks/stripe` reads the raw body and verifies it with `Stripe.webhooks.constructEvent`. For `customer.subscription.created`, `.updated` and `.deleted` it writes the subscription's status and the plan of its price to the member, skips an event id it has seen, and does not let an older event undo a newer one, since Stripe does not promise the order. The app never calls Stripe on a page view or a token request.
4. **The token is the gate.** `POST /api/token` reads the member and refuses anything other than `active` or `trialing` with `403`. The Member plan gets `publish: false` with the `message` grant for raised hands; the Speaker plan may also publish the camera and the microphone. The token lives five minutes, so a reconnect after that goes through the check again.
5. **The live page.** `/live` is a Server Component that sends a signed-out visitor or a non-member back to the plans before anything loads; the token route checks again. The page mounts `RoomProvider` with `getToken` pointed at the token route, shows the host's screen share and camera large, and plays the room's audio. **Raise hand** sends a message on the topic `hand` to the host's identity; the first send is retried while the message channel is still opening.
6. **The subscription ends.** When an event takes a member from access to no access (`past_due`, `unpaid`, `canceled`, or `customer.subscription.deleted`), the webhook removes their identity from the live room with `participants.remove`. Their page gets `disconnected` with the reason `kicked` and says the subscription has ended; a new token is refused. If they were not in the room, `not_found` is fine.
7. **Plans and billing.** **Manage billing** opens Stripe's customer portal, where members change plans, update the card or cancel. A plan change arrives as `customer.subscription.updated` and applies from the next token.

## Webhooks

When the app is deployed, add an endpoint in the Stripe dashboard (Developers, Webhooks) with the URL `https://<your app>/api/webhooks/stripe` and the events `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`. Put its signing secret (`whsec_...`) in `STRIPE_WEBHOOK_SECRET` and deploy again. Turn on the customer portal in the Stripe dashboard (Settings, Billing, Customer portal), with plan switching between the two prices if you want members to change plans there.

## Before you go live

- **Your sign-in.** The email sign-in is a stand-in: anyone can type any address. Use your real accounts (Auth.js or your existing login) and keep the member id on the account.
- **Speakers.** Every member on the Speaker plan may turn on the camera. For a host who picks speakers, keep a list of who is on stage, give them a token with the camera on request, and reconnect their page with it.
- **Room size.** Free rooms hold 10 people, Pro 25 and Business 100, the host included. For more members than a room holds, run more sessions or give members a [WHEP](https://purpleume.com/docs/whep/) viewer.
- **Several rooms.** This example has one room, `LIVE_ROOM`. For a schedule, keep sessions with their room names and times, and check the time in the token route.
- **Replays.** Members who expect recordings need your own recorder: a Go or Python program that joins the room as a participant and writes the host's tracks to your storage. Tell members when a session is recorded.
- **Live mode.** Test with Stripe's test mode first. For real payments, use the live keys, live prices and a live webhook endpoint.
- **Spending limit.** Set a spending limit in the purpleUMe dashboard.
- **The secrets.** Do not give the purpleUMe secret, the Stripe keys or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set STRIPE_SECRET_KEY` or `Set STRIPE_PRICE_MEMBER` | Add the Stripe test secret key and the price ids in the same place |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters |
| `Add an Upstash Redis database` | On Vercel the members need Redis: add Upstash under Storage in the project, and deploy again |
| The page stays on the plans after paying | The webhook did not arrive. On your computer, check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed. When deployed, look at the endpoint's deliveries in the Stripe dashboard |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between Stripe and the application changed the body |
| `a subscription is needed to join` | The member's subscription is not `active` or `trialing`. Check it in the Stripe dashboard |
| "The host is not live yet" | Go live on the host's page |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a made-up purpleUMe secret, Stripe events signed with Stripe's own test helper, and stand-ins for the Stripe client and the REST client: the status and plan from each subscription event, a repeated delivery, an older event, a wrong or missing signature and a changed body, removing a member whose access ended, the token refused without a subscription and for `past_due`, `canceled`, `incomplete` and `unpaid`, the grants of each plan, the host's token, and the Checkout and portal requests. No request goes to purpleUMe or Stripe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [messages](https://purpleume.com/docs/messages/).
