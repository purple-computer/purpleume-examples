# Webhooks on Cloudflare Workers: verify, de-duplicate, answer at once

A purpleUMe webhook receiver as a Cloudflare Worker. It verifies each delivery with the Web Crypto API on the raw body, records the event id in a D1 database so that a repeated delivery is skipped, sends the event to a Cloudflare Queue and answers `200` straight away. The queue consumer, in the same Worker, does the work: it stores `moderation.flagged` events for staff and keeps a row per region that says whether moderation is available. A cron trigger reads `GET /v1/events` every 10 minutes and puts what the webhook missed through the same steps.

Webhooks cost nothing. See [pricing](https://purpleume.com/pricing/) for the minutes they report.

| File | What it does |
| --- | --- |
| [`src/index.ts`](src/index.ts) | The Worker: `POST /webhooks/purpleume`, the queue consumer and the cron trigger |
| [`src/verify.ts`](src/verify.ts) | The signature: `t` and every `v1` from `Purpleume-Signature`, HMAC-SHA256 with `crypto.subtle`, 5 minutes of tolerance |
| [`src/pipeline.ts`](src/pipeline.ts) | `INSERT OR IGNORE` of the event id, then `env.EVENTS.send`; and the catch-up from `GET /v1/events` |
| [`src/handle.ts`](src/handle.ts) | What the consumer does per event type: put your own work here |
| [`migrations/0001_init.sql`](migrations/0001_init.sql) | The D1 tables: event ids, moderation flags, moderation status |
| [`wrangler.jsonc`](wrangler.jsonc) | The D1 binding, the queue (producer and consumer) and the cron trigger |
| [`test/worker.test.ts`](test/worker.test.ts) | Tests in workerd with a local D1 database: signatures, repeats, the consumer, the catch-up |

## Run it

You need Node.js 20.9 or later and a purpleUMe account. Running on your computer needs no Cloudflare account.

1. Install the packages, create the local database and your `.dev.vars` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-cloudflare-workers
   npm install
   npx wrangler d1 migrations apply purpleume-webhooks --local
   cp .env.example .dev.vars
   ```

2. Check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   npm test
   ```

3. To try the catch-up with your own project, put an API key secret (`pum_sk_...`) in `.dev.vars` as `PURPLEUME_API_SECRET` and any value as `PURPLEUME_WEBHOOK_SECRET`, then start the Worker with the cron trigger exposed and run it once:

   ```sh
   npx wrangler dev --test-scheduled
   curl "http://localhost:8787/__scheduled?cron=*/10+*+*+*+*"
   npx wrangler d1 execute purpleume-webhooks --local --command "SELECT type, COUNT(*) FROM processed_events GROUP BY type"
   ```

   Every event of your project from the last day is now recorded once, and the consumer has handled each.

### On Cloudflare

purpleUMe delivers webhooks to a public `https://` address, so the receiver runs on Cloudflare:

1. Create the database and the queue, and put the database's id in [`wrangler.jsonc`](wrangler.jsonc) in place of the zeros:

   ```sh
   npx wrangler login
   npx wrangler d1 create purpleume-webhooks
   npx wrangler queues create purpleume-events
   npx wrangler d1 migrations apply purpleume-webhooks --remote
   ```

2. Deploy, then add a webhook endpoint in the [dashboard](https://dashboard.purpleume.com/) with the address `https://webhook-cloudflare-workers.<your subdomain>.workers.dev/webhooks/purpleume`. Copy its signing secret (`whsec_...`), shown only once, and store it with the API key secret:

   ```sh
   npx wrangler deploy
   npx wrangler secret put PURPLEUME_WEBHOOK_SECRET
   npx wrangler secret put PURPLEUME_API_SECRET
   ```

3. Send a test event from the dashboard (or `POST /v1/webhooks/{webhookId}/test`) while `npx wrangler tail` is open. The log shows `webhook.test`.

## How it works

1. **The raw body.** The handler reads `request.arrayBuffer()`, before anything parses it, because the signature covers the exact bytes that were sent.
2. **The signature.** `Purpleume-Signature` is `t=<unix seconds>,v1=<hex>`, with a second `v1` for 24 hours after you rotate the secret. The Worker computes `HMAC-SHA256(secret, "<t>.<raw body>")` with `crypto.subtle` and accepts the delivery if any `v1` matches (`crypto.subtle.verify` compares in constant time) and `t` is at most 5 minutes from its clock. Anything else is answered with `400`.
3. **Once per event id.** `INSERT OR IGNORE INTO processed_events` with the event id as the primary key. D1 runs it against one database, so of two copies arriving together exactly one inserts a row; `meta.changes` is `0` for the other, which gets `200` and nothing more. Any `2xx` ends purpleUMe's retries.
4. **Answer, then work.** `env.EVENTS.send(event)` puts the event on the queue and the handler answers `200`; purpleUMe waits at most 10 seconds. If the queue refuses, the id is deleted again and the handler fails, so purpleUMe's retry is handled.
5. **The consumer.** The `queue` handler goes through the batch and acknowledges each message after its work is done. A message that throws is retried after 30 seconds, up to 5 times. The work is written so that running it twice leaves the same rows: `moderation.flagged` is stored keyed on the event id, and `moderation.unavailable` and `moderation.recovered` update the region's row only with a newer event, because deliveries are not ordered. `usage.free_tier_threshold` goes to the log, where you can send yourself an email instead. Unknown event types are accepted and ignored.
6. **The catch-up.** With `PURPLEUME_API_SECRET` set, the `scheduled` handler reads `GET /v1/events` from a day before the newest event it has recorded, page by page, and sends each event through step 3. Events delivered by the webhook are skipped; events of a disabled endpoint or an outage are handled.

KV would not do for step 3: it is eventually consistent, so two copies arriving within a second can both find the key missing. `ctx.waitUntil` could also run the work after the answer, but nothing retries it when it throws; the queue does.

## Before you go live

- **Staff pages.** The flags and the status are in D1. Show them in your admin pages, or read them with `wrangler d1 execute ... --remote`. Fill in details from `GET /v1/moderation/incidents` with the `incident_id`.
- **Act on flags.** This receiver records flags. To end a call or ban someone, call the REST API from the consumer (`DELETE /v1/rooms/{room}/participants/{identity}?ban=true`) with the API key secret.
- **Old ids.** `processed_events` grows by one row per event. Events can be listed for 30 days, so a scheduled `DELETE FROM processed_events WHERE created < <30 days ago>` keeps it small.
- **The catch-up's cost.** It reads a day of events every 10 minutes, and each read is one D1 query per event. For a busy project, keep a bookmark and read from there, or run it less often.
- **A dead-letter queue.** Add `dead_letter_queue` to the consumer in `wrangler.jsonc` so that events that fail 5 times are kept for you to look at.
- **Secrets.** They live in Worker secrets only: never in `wrangler.jsonc`, a page or a log.

## If it does not work

| What you see | What to do |
| --- | --- |
| `not configured` (500) | Set `PURPLEUME_WEBHOOK_SECRET`: in `.dev.vars`, or with `npx wrangler secret put` |
| `invalid signature` (400) for every delivery | The secret is not the one of this endpoint, or something in front of the Worker changed the body. A rotated secret: switch within 24 hours |
| `timestamp too far from now` in the log | The delivery was signed more than 5 minutes ago: a replay, or one you resent by hand from an old copy |
| `no such table: processed_events` | Apply the migrations: `npx wrangler d1 migrations apply purpleume-webhooks --local` (or `--remote`) |
| `GET /v1/events answered 401` | Check that `PURPLEUME_API_SECRET` is complete and that the key has not been revoked |
| The dashboard shows `http_4xx` or `http_5xx` deliveries | Open `npx wrangler tail` and send a test event; every non-2xx answer is retried for about a day |

## Test

```sh
npm test
```

runs the tests in workerd, the runtime of Cloudflare Workers, with [`@cloudflare/vitest-plugin`](https://developers.cloudflare.com/workers/testing/vitest-integration/) and a local D1 database built from `migrations/`: a valid signature, a body with one space more, a wrong secret, an old timestamp and two `v1` values; a delivery recorded and queued, a repeated delivery answered without queueing, a bad signature recording nothing, the id forgotten when the queue fails; the consumer storing a flag, keeping the newest status and retrying only the message that failed; and the catch-up reading two pages and queueing only the new events. `npm run typecheck` checks the types.

More: [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/), [REST API](https://purpleume.com/docs/api/), [documentation](https://purpleume.com/docs/).
