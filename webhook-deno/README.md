# Webhooks in Deno: verify, de-duplicate with Deno KV, answer at once

A purpleUMe webhook receiver on `Deno.serve`. It verifies each delivery on the raw body with `verifyWebhook` from the [Node.js server SDK](https://purpleume.com/docs/server-sdks/), which Deno runs from npm, and then makes one atomic Deno KV commit that records the event id and puts the event on a KV queue, so a repeated delivery is skipped and the reply goes out straight away. The queue listener does the work: it keeps who is in each room from `participant.joined` and `participant.left`, and posts a line to your team chat when a room starts. With an API key secret set, a `Deno.cron` job reads `GET /v1/events` every 10 minutes and puts what the webhook missed through the same commit.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Webhooks cost nothing. See [pricing](https://purpleume.com/pricing/) for the minutes they report.

| File | What it does |
| --- | --- |
| [`main.ts`](main.ts) | `POST /webhooks/purpleume` and `GET /healthz`, the queue listener and the cron job |
| [`pipeline.ts`](pipeline.ts) | The atomic commit: check that the event id is new, record it, queue the event; and the catch-up from `GET /v1/events` |
| [`handle.ts`](handle.ts) | What the listener does per event type: put your own work here |
| [`main_test.ts`](main_test.ts) | Tests with an in-memory KV: signatures, repeats, the presence, the team chat, the catch-up |
| [`deno.json`](deno.json) | The tasks with their permission flags, `@purpleume/server` from npm, and KV and cron turned on |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container and the settings for Render and Railway |

## Run it

You need [Deno](https://docs.deno.com/runtime/) 2.9 or later and a purpleUMe account.

1. Create your `.env` file and check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-deno
   cp .env.example .env
   deno task test
   ```

2. purpleUMe delivers webhooks to a public `https://` address. Deploy the receiver (below), or start it on your computer with `deno task dev` and expose port 8080 with a tunnel such as `cloudflared tunnel --url http://localhost:8080`.
3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint with the address `https://<your host>/webhooks/purpleume`. Copy its signing secret (`whsec_...`), shown only once, into `.env` (or the service's variables) as `PURPLEUME_WEBHOOK_SECRET`, and restart.
4. Send a test event from the dashboard (or `POST /v1/webhooks/{webhookId}/test`). The log shows `webhook.test`. Then join a room: the log shows how many people are in it.

To try the catch-up, put an API key secret (`pum_sk_...`) in `.env` as `PURPLEUME_API_SECRET`. The job runs at every tenth minute of the hour and logs how many events it listed and how many were new.

### On Render or Railway

- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `webhook-deno/render.yaml`. It asks for the webhook secret, the API key secret and the team chat URL; leave the last two empty if you do not use them.
- **Railway.** Create a service from this repository with the root directory `webhook-deno`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.

Run one instance: Deno KV is a SQLite file in that instance. The image runs on the distroless Deno image as a user other than root, with the same permission flags as `deno task start`.

## How it works

1. **The raw body.** The handler reads `request.arrayBuffer()` before anything parses it, because the signature covers the exact bytes that were sent.
2. **The signature.** `verifyWebhook(rawBody, header, secret)` from `@purpleume/server` checks `Purpleume-Signature`: `t=<unix seconds>,v1=<hex>`, with a second `v1` for 24 hours after you rotate the secret. It accepts the delivery if any `v1` is `HMAC-SHA256(secret, "<t>.<raw body>")` and `t` is at most 5 minutes from the clock, and returns the event. Anything else throws `WebhookSignatureError`, answered with `400`. The SDK uses `node:crypto`, which Deno provides.
3. **Once per event id, in one commit.** `kv.atomic().check({ key: ['events', id], versionstamp: null })` passes only if the id has never been recorded. The same commit sets the key (kept 30 days with `expireIn`), raises `['newest']` with `max`, and calls `enqueue(event)`. Of two copies arriving together exactly one commits; the other gets `ok: false`, and then `200 duplicate` with nothing queued. Any `2xx` ends purpleUMe's retries.
4. **Answer, then work.** The handler answers `200` as soon as the commit is done; purpleUMe waits at most 10 seconds. `kv.listenQueue` runs the work. A listener that throws is called again with the same event after 1 s, 5 s, 30 s, 2 min and 10 min (the `backoffSchedule` given to `enqueue`).
5. **The work.** Queue messages can arrive more than once, and deliveries are not ordered. So for each person in a room the listener keeps the newest of `participant.joined` and `participant.left` by the event's `created` time, with a versionstamp check on the write, and counts the people whose newest event is a join. `room.finished` clears the room. `room.started` posts `{"text": "Room <name> has started."}` to `TEAM_CHAT_WEBHOOK_URL`; a failed post throws, so the queue tries again. Unknown event types are accepted and ignored.
6. **The catch-up.** With `PURPLEUME_API_SECRET` set, `Deno.cron` runs every 10 minutes. It reads `GET /v1/events` with `PurpleumeClient.events.listAll`, from a day before the newest event recorded, and sends each event through step 3. Events delivered by the webhook are skipped; events of a disabled endpoint or an outage are handled.
7. **Permissions.** `deno task start` allows the network for the port, the purpleUMe API and two team chat hosts, five environment variables, and reading and writing `data/` (the KV file) only.

## Before you go live

- **Keep the KV file.** The ids, the queue and the presence live in `data/webhooks.kv`. A container's disk starts empty on each deploy: mount a volume at `/app/data` (a Render disk, a Railway volume), or the catch-up handles the last day's events again after a deploy. The work in `handle.ts` is written to be safe to repeat, so yours should be too.
- **The team chat host.** If your chat's webhook is not on `hooks.slack.com` or `chat.googleapis.com`, add its host to `--allow-net` in `deno.json` and the `Dockerfile`.
- **The catch-up's cost.** It reads a day of events every 10 minutes, one KV commit per event. For a busy project, keep the last cursor and read from there, or run it less often.
- **Status for your pages.** `participantsIn(kv, room)` in `handle.ts` gives the people in a room. Serve it from your own routes, behind your sign-in.
- **Act on events.** To end a call or ban someone from a handler, call the REST API with `PurpleumeClient` (`participants.remove(room, identity, { ban: true })`).
- **Secrets.** They live in the service's variables only: never in `deno.json`, the image or a log.

## If it does not work

| What you see | What to do |
| --- | --- |
| `not configured` (500) | Set `PURPLEUME_WEBHOOK_SECRET` in `.env` or the service's variables |
| `invalid signature` (400) for every delivery | The secret is not the one of this endpoint, or something in front of the server changed the body. A rotated secret: switch within 24 hours |
| `The signature timestamp is outside the tolerance window` in the log | The delivery was signed more than 5 minutes ago: a replay, or the server's clock is off |
| `NotCapable: Requires net access to "<host>"` | The team chat URL is on another host: add it to `--allow-net` |
| `NotCapable: Requires read access` or `write access` | Set `KV_PATH` inside `data/`, or change the flags with it |
| `catch-up` never appears in the log | Set `PURPLEUME_API_SECRET`; the job runs at minutes 0, 10, 20 and so on |
| The dashboard shows `http_4xx` or `http_5xx` deliveries | Look at the log and send a test event; every non-2xx answer is retried for about a day |

## Test

```sh
bash ci.sh
```

checks the lock file, the formatting, the lint rules and the types, then runs `deno task test` with an in-memory KV and a real queue listener: a delivery signed with the SDK's `signWebhook` recorded and queued once and its repeat answered without queueing; a wrong secret, a body with one space more, an old timestamp and a missing header refused with nothing recorded; two `v1` values accepted; the presence keeping the newest event per person in any order, a repeat changing nothing, and `room.finished` clearing the room; the team chat post and a failed post throwing; and the catch-up reading two pages through a stand-in `fetch` and queueing only the event the webhook missed.

More: [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [documentation](https://purpleume.com/docs/).
