# Webhooks: a receiver that verifies, de-duplicates and catches up

A webhook receiver on Node's own `http` module, without a framework. It checks the signature of every delivery, handles each event once even when it arrives twice, and recovers the events it missed while it was down.

| File | What it does |
| --- | --- |
| [`server.mjs`](server.mjs) | Listens on `POST /webhook`, and catches up once when it starts |
| [`receiver.mjs`](receiver.mjs) | Reads the raw body, verifies the signature with `@purpleume/server` and answers |
| [`seen-events.mjs`](seen-events.mjs) | Remembers the ids of the events already handled, in a file |
| [`handle-event.mjs`](handle-event.mjs) | What to do with each event type: put your own work here |
| [`catch-up.mjs`](catch-up.mjs) | Reads `GET /v1/events` and handles the events that were not delivered |
| [`test/receiver.test.mjs`](test/receiver.test.mjs) | Sends locally signed deliveries to the receiver |
| [`test/handle-event.test.mjs`](test/handle-event.test.mjs) | Checks what the handler logs for `moderation.paused` and `moderation.resumed` |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/).

1. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhooks
   npm install
   cp .env.example .env
   ```

2. Check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   npm test
   ```

3. Start a tunnel to port 3000 and note its `https://` address. With cloudflared:

   ```sh
   cloudflared tunnel --url http://localhost:3000
   ```

4. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhook`, for example `https://example.trycloudflare.com/webhook`. Copy its signing secret (`whsec_...`); it is shown only once. You can also create the endpoint with [`POST /v1/webhooks`](https://purpleume.com/docs/api/).
5. Put the signing secret in `.env` as `PURPLEUME_WEBHOOK_SECRET`. To catch up, also put an API key secret (`pum_sk_...`) of the same project in `PURPLEUME_API_SECRET`. Then start the receiver:

   ```sh
   npm start
   ```

6. Send a test event. It reaches the endpoint whatever event types the endpoint subscribes to:

   ```sh
   curl -X POST https://api.purpleume.com/v1/webhooks/<webhook id>/test \
     -H "Authorization: Bearer $PURPLEUME_API_SECRET"
   ```

   The receiver prints `[webhook] ... webhook.test: ...`. Join a room, for example with the [quickstart](../quickstart/), to see `room.started`, `participant.joined` and the others.

7. To recover what was missed while the receiver was down:

   ```sh
   npm run catch-up                          # since the last event handled
   npm run catch-up -- 2026-12-01T00:00:00Z  # since a time of your choice
   ```

## How it works

1. `readRawBody` reads the body as bytes, and `verifyWebhookRequest` checks the `Purpleume-Signature` header against those bytes and the signing secret. A body that a JSON parser has read and written again has other bytes, and the signature no longer matches. The signature must also be at most 5 minutes old. What does not verify gets `400`.
2. A delivery can arrive more than once: purpleUMe retries everything that is not answered with `2xx` within 10 seconds, and a delivery can be resent. `seen-events.mjs` runs the handler only for an event id it has not seen, and records the id after the handler succeeded. A repeated delivery still gets `204`, so that the retries stop.
3. If the handler throws, the receiver answers `500` and does not record the id. purpleUMe tries again later with the same event id.
4. `handle-event.mjs` has a case for the types it uses, including `webhook.test` and `moderation.paused` / `moderation.resumed` (the account's moderation stopped and runs again; `room` is `null` when no room was open), and a default branch for everything else. New event types can appear at any time and must be answered with `2xx` too.
5. An endpoint that fails for about 24 hours, or that is disabled, does not get the events of that time later. `GET /v1/events` lists the project's events of the last 30 days, oldest first. `catch-up.mjs` pages through it with `client.events.listAll()`, starting 24 hours before the newest event already handled, because deliveries are not ordered, and hands each event to the same store and handler. Events that came by webhook are skipped.

## Before you use it in your application

- The store is a file plus a copy in memory. That is enough for one process on one machine. With several instances, or where the disk does not last (serverless platforms, most containers), keep the ids in your database: a unique index on the event id, and the insert in the same transaction as the work the event causes. A store in memory alone forgets everything on restart, so a delivery that is retried after a restart is handled twice.
- Do slow work after answering, for example from a queue. Anything not answered within 10 seconds counts as failed and comes again.
- Deliveries are not ordered: `participant.left` can arrive before `participant.joined`. Use `created` and the session ids (`sid`).
- The receiver listens on `127.0.0.1`, where a tunnel or a reverse proxy on the same machine reaches it. The signature decides which requests are trusted. In production the endpoint must be `https://`, on a public address, and answer without a redirect.
- Run the catch-up after every outage and after you enable a disabled endpoint, or on a schedule. The receiver also runs it once when it starts, if `PURPLEUME_API_SECRET` is set.
- When you rotate the signing secret, deliveries are signed with the old and the new secret for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Rejected a delivery: mismatch` | `PURPLEUME_WEBHOOK_SECRET` is not the secret of this endpoint, or something between purpleUMe and the receiver changed the body |
| `Rejected a delivery: expired` | The computer's clock is more than 5 minutes off; synchronise it |
| Nothing arrives | Check that the endpoint URL ends in `/webhook`, that the tunnel still runs and has the same address, and that the endpoint is enabled. The delivery log of the endpoint shows the status your receiver returned |
| `Catch-up failed` with `unauthorized` | Check `PURPLEUME_API_SECRET`; it must be a key of the project that owns the endpoint |
| The same event is handled again after a restart | `SEEN_EVENTS_FILE` points to another file, or the file was deleted |

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/#verify-a-webhook), [REST API](https://purpleume.com/docs/api/).
