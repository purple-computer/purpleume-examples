# Alert your team at the free allowance threshold, in Node.js

A webhook endpoint that turns `usage.free_tier_threshold` into a message in your team chat and a banner on an admin page. purpleUMe sends that event when the account has used 80 percent and then 100 percent of its free allowance in the billing period, or, on the Pro and Business plans, of its monthly spending limit. The endpoint verifies each delivery on its raw body, handles each event id once, adds the account's usage at that moment from `GET /v1/usage`, and keeps the alert on the page until someone acknowledges it.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Webhooks cost nothing,** and neither does reading usage. See [pricing](https://purpleume.com/pricing/) for what the allowance covers.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-free-tier-alert&project-name=recipe-free-tier-alert&repository-name=recipe-free-tier-alert&env=PURPLEUME_WEBHOOK_SECRET,ADMIN_PASSCODE&envDescription=The%20signing%20secret%20of%20your%20webhook%20endpoint%20(whsec_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the handled ids and the open alert, and asks for the endpoint's signing secret and an admin passcode. Add `PURPLEUME_API_SECRET` and `ALERT_WEBHOOK_URL` in the project's environment variables afterwards if you want them. On Vercel, `public/index.html` is the admin page and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: raw body, signature, claim the event id, handle, mark done |
| [`lib/threshold.js`](lib/threshold.js) | `handleEvent`: the alert text for each meter, the usage now from `GET /v1/usage`, the post to your team chat |
| [`lib/store.js`](lib/store.js) | The handled ids and the open alert: Upstash Redis, or memory on your computer |
| [`api/alert.js`](api/alert.js) | `GET /api/alert`: the open alert; `POST /api/alert`: acknowledge it. Admin passcode only |
| [`public/index.html`](public/index.html) | The admin page with the banner and an **Acknowledge** button |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and for real deliveries a public `https://` address: deploy it, or run a tunnel such as [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/) to your computer.

1. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-free-tier-alert
   npm install
   cp .env.example .env
   ```

2. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint with the address `https://<your address>/api/webhook`, subscribed to `usage.free_tier_threshold` (or to every event). Copy its signing secret (`whsec_...`) into `.env` as `PURPLEUME_WEBHOOK_SECRET`, and choose an `ADMIN_PASSCODE` of at least 12 characters.
3. Optional: put an API key secret (`pum_sk_...`) in `PURPLEUME_API_SECRET` for the usage at the moment of the alert, and the address of an incoming webhook of your team chat in `ALERT_WEBHOOK_URL`. Slack, Google Chat and Mattermost accept the `{"text": "..."}` it sends.
4. Start the server:

   ```sh
   npm run dev
   ```

5. Send a test event from the dashboard: the log shows that the endpoint accepted it and ignored it, since it is not a threshold. A real threshold arrives at most twice per billing period. To see the whole path now, send yourself a signed one, as the tests do:

   ```sh
   node --env-file=.env --input-type=module -e "
   import { signWebhook } from '@purpleume/server';
   const raw = JSON.stringify({ id: 'evt_try_1', type: 'usage.free_tier_threshold', created: Math.floor(Date.now() / 1000), region: null, project: 'prj_try', apiVersion: '2026-11-01',
     data: { meter: 'free_allowance', percent: 80, used: 80000000, included: 100000000, usedUsd: '80.00', allowanceUsd: '100.00', periodStart: '2026-12-01T00:00:00Z', periodEnd: '2027-01-01T00:00:00Z' } });
   const res = await fetch('http://localhost:3000/api/webhook', { method: 'POST', headers: { 'Purpleume-Signature': signWebhook(raw, process.env.PURPLEUME_WEBHOOK_SECRET) }, body: raw });
   console.log(res.status, await res.text());"
   ```

   The message reaches your chat, and http://localhost:3000 shows the banner after you type the passcode.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-free-tier-alert`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_WEBHOOK_SECRET`, `ADMIN_PASSCODE`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `TRUST_PROXY=1` in the service's variables (and the two optional ones), give it a public domain, and use `https://<domain>/api/webhook` as the endpoint address.

## How it works

1. **The signature.** `verifyWebhookRequest(raw, request.headers, secret)` checks the `Purpleume-Signature` header against the exact bytes that arrived, and that its time is within 5 minutes, then parses the event. A delivery that fails gets `400` and touches nothing.
2. **Once per event.** `SET free-tier-alert:event:<id> processing NX EX 60` succeeds for exactly one caller, so a retried or resent delivery, which keeps its `id`, cannot send the alert twice. After the handler, the id is kept as `done` for 30 days.
3. **The event.** `data.meter` says what was crossed: `free_allowance` (the free allowance of the account, all projects together) or `spending_limit` (the monthly spending limit of a Pro or Business account). `data.percent` is 80 or 100. For these two meters `usedUsd` and `allowanceUsd` are the amounts in US dollars, and `periodEnd` is when the billing period, and the allowance, starts again. `region` is `null`: the event is about the account, not a room.
4. **The numbers now.** With `PURPLEUME_API_SECRET` set, `handleEvent` calls `usage.get({ from: today, to: today })` and adds `freeTier.usedUsd` of `freeTier.allowanceUsd` and the plan, which have moved on since the event. If that call fails, the alert goes out without them.
5. **The alert.** The text says what happens at 100 percent: on the Free plan new joins are refused and open rooms close 5 minutes later; at a spending limit new joins are refused and open rooms close within 30 minutes. It is stored as the open alert (100 replaces 80) and posted to `ALERT_WEBHOOK_URL`. If the chat answers with an error, the id is released and the endpoint answers `500`; purpleUMe retries the delivery and the retry posts it.
6. **Other events.** Every other type is accepted with `200` and ignored, so the endpoint can share a subscription with the rest of your webhooks.

## Before you go live

- **Decide what the app does.** Alerting is the start. Some teams switch new rooms to audio only (`maxResolution: 'audio'` in the tokens they mint) while the alert is open, or move to a paid plan before 100 percent. Leave calls that are running alone, and put such a switch behind a setting your team controls.
- **It arrives rarely.** At most twice per billing period and meter, so a broken endpoint can go unnoticed for months. Keep the tests in your CI, and send a test event from the dashboard after each deploy.
- **Missed deliveries.** An endpoint that fails for about a day, or is disabled, does not get those events later. Read them with `GET /v1/events?type=usage.free_tier_threshold` and send them through the same handler; see [recipe-events-catch-up](../recipe-events-catch-up/).
- **Redis.** On Vercel each request can run in another instance, so the ids and the alert must be in Redis; the function answers 500 without it. With memory, `server.mjs` forgets them when it restarts.
- **Your sign-in.** The passcode stands in for your staff accounts. The page shows what the account has used, so keep it to the people who handle billing.
- **Answer within 10 seconds.** The usage call and the chat post each give up after 4 seconds.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET on the server` or `Set ADMIN_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `Rejected a delivery: mismatch` | The secret is not this endpoint's, or something between purpleUMe and the function changed the body. Copy the secret again |
| `Rejected a delivery: expired` | The server's clock is off by more than 5 minutes. Sync it |
| `Add an Upstash Redis database to the project` | On Vercel, add one under **Storage**, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `GET /v1/usage failed: unauthorized` | `PURPLEUME_API_SECRET` is incomplete or the key was revoked. The alert still goes out |
| `Could not handle ...: team chat answered 404` | `ALERT_WEBHOOK_URL` is wrong. purpleUMe retries the delivery; fix the address in the meantime |
| `Wrong passcode` on the page | Type the passcode again |

## Test

```sh
npm test
```

runs the endpoint with locally signed deliveries: a threshold becomes one chat message and an open alert with the usage now, a repeated delivery sends nothing, 100 percent replaces 80 and says what stops, the spending limit and meters counted in minutes, a failing chat is retried, the alert goes out when `GET /v1/usage` fails, other event types are ignored, a wrong secret, a reformatted body, an old timestamp or a missing header gets `400` before anything runs, and the admin routes need the passcode. No request goes to purpleUMe.

More: [webhooks](https://purpleume.com/docs/webhooks/), [concepts](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [pricing](https://purpleume.com/pricing/).
