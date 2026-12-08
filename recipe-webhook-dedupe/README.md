# Process each purpleUMe webhook once, in Node.js

A webhook endpoint that verifies every delivery on its raw body and runs your code once per event, even when the same event arrives twice. purpleUMe retries anything that did not get a `2xx` within 10 seconds and lets you resend a delivery by hand; the event keeps its `id` every time, so the endpoint claims that id with one atomic Redis command before doing any work.

**Webhooks cost nothing.** The endpoint receives the events of your project's rooms; see [pricing](https://purpleume.com/pricing/) for the calls themselves.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-webhook-dedupe&project-name=recipe-webhook-dedupe&repository-name=recipe-webhook-dedupe&env=PURPLEUME_WEBHOOK_SECRET&envDescription=The%20signing%20secret%20of%20your%20webhook%20endpoint%20(whsec_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the processed ids, and asks for the endpoint's signing secret. On Vercel, `api/webhook.js` is a function at `/api/webhook`.

| File | What it does |
| --- | --- |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: raw body, signature, claim the id, handle, mark done |
| [`lib/processed.js`](lib/processed.js) | The processed ids: `SET NX` with an expiry in Upstash Redis, or memory on your computer |
| [`lib/handle-event.js`](lib/handle-event.js) | What to do with each event type: put your own work here |
| [`server.mjs`](server.mjs) | For your computer and for Railway: the same function on Node's own `http` module |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and for real deliveries a public `https://` address: deploy it, or run a tunnel such as [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/) to your computer.

1. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-webhook-dedupe
   npm install
   cp .env.example .env
   ```

2. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint with the address `https://<your address>/api/webhook`. Copy its signing secret (`whsec_...`) into `.env` as `PURPLEUME_WEBHOOK_SECRET`. Leave the Redis values empty to keep the ids in memory, or copy them from a database at [upstash.com](https://upstash.com/).
3. Start the server:

   ```sh
   npm run dev
   ```

4. Send a test event from the dashboard. The log shows `webhook.test`. Then open the endpoint's delivery log and resend that delivery: the log shows `already handled, skipped`, and purpleUMe records a `200` for both.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-webhook-dedupe`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_WEBHOOK_SECRET`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the service's variables, give it a public domain, and use `https://<domain>/api/webhook` as the endpoint address.

## How it works

1. **The raw body.** The signature is an HMAC of the exact bytes that were sent. On Vercel the function reads `await request.arrayBuffer()`; `server.mjs` reads the stream with `readRawBody` (1 MiB at most). Nothing parses the JSON first: JSON parsed and serialised again is other bytes, and the signature would not match.
2. **The signature.** `verifyWebhookRequest(raw, request.headers, secret)` checks the `Purpleume-Signature` header (any of its `v1` values, so a secret rotation works), that its time is within 5 minutes, and then parses the event. A delivery that fails gets `400` and touches nothing.
3. **The claim.** `SET webhook-event:<id> processing NX EX 60` succeeds for exactly one caller. Two copies arriving together cannot both pass, which a `GET` followed by a `SET` (or a `SELECT` before an `INSERT`) would allow.
4. **Handled once.** The caller that got the claim runs `handleEvent`, then sets the key to `done` for 30 days, the time a delivery can still be resent. Every other copy gets `200` with `duplicate` (already done) or `in_progress` (another copy is running now) and runs nothing.
5. **Failures.** If the handler throws, the claim is deleted and the answer is `500`; purpleUMe retries the delivery with the same id, and the retry is handled. If the process dies in the middle, the claim runs out after 60 seconds and a retry takes over.
6. **Unknown types.** New event types can appear at any time. `handleEvent` logs them and the endpoint answers `200`.

## With a database

When the work writes to a database, put the id in that database, in the same transaction as the work. Then the work and the record that it was done commit together or not at all, which Redis next to a database cannot promise:

```sql
CREATE TABLE processed_events (id text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
```

```js
await db.query('BEGIN');
const { rowCount } = await db.query('INSERT INTO processed_events (id) VALUES ($1) ON CONFLICT DO NOTHING', [event.id]);
if (rowCount === 0) { await db.query('ROLLBACK'); return json({ status: 'duplicate' }); }
await handleEvent(event, db); // your writes, on the same connection
await db.query('COMMIT');
```

A second copy that arrives while the first transaction is open waits on the primary key, then finds the row. Delete rows older than 30 days on a schedule.

## Before you go live

- **Answer within 10 seconds.** Slower work belongs in a job queue: enqueue it with the event id in the same step as the claim, and have the job check the id too, because queues can deliver twice as well.
- **Order.** Deliveries are not ordered: `participant.left` can arrive before `participant.joined`. Use `created` and the session ids (`room.sid`, `participant.sid`) rather than arrival order.
- **Missed events.** An endpoint that fails for about a day, or is disabled, does not get those events later. Read them with `GET /v1/events` and send them through the same claim, so the ones that did arrive are skipped; the [webhooks](../webhooks/) example does this.
- **Redis.** On Vercel each request can run in another instance, so the ids must be in Redis; the function answers 500 without it. With memory, `server.mjs` forgets the ids when it restarts.
- **Secret rotation.** After rotating the signing secret, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET on the server` | Add the value to `.env` or to the project's environment variables, and restart |
| `Rejected a delivery: mismatch` | The secret is not this endpoint's, or something between purpleUMe and the function changed the body. Copy the secret again |
| `Rejected a delivery: format` | The request had no valid `Purpleume-Signature` header: it did not come from purpleUMe |
| `Rejected a delivery: expired` | The server's clock is off by more than 5 minutes. Sync it |
| `Add an Upstash Redis database to the project` | On Vercel, add one under **Storage**, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `Redis: ...` in the log, and `500` | The Redis URL or token is wrong. purpleUMe retries the deliveries; nothing is lost while you fix it |
| The delivery log shows `http_5xx` | Your handler threw; the log says why. The retry runs it again |

## Test

```sh
npm test
```

runs the endpoint with locally signed deliveries: the same event twice is handled once and both get `200`, two copies at the same moment run the handler once, a failed handler is handled again on the retry, a wrong secret, a reformatted body, an old timestamp or a missing header gets `400` before anything runs, unknown types are accepted, and a claim left by a crash runs out. `test/redis.test.mjs` checks the Redis commands against a fake Upstash endpoint. No request goes to purpleUMe.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
