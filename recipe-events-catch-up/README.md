# Catch up on missed events with GET /v1/events, in Node.js

A Node.js job that reads `GET /v1/events` from where it last stopped and passes every event your webhook endpoint did not handle to the same handler, oldest first, each one once. Webhook deliveries are retried for about a day, but an endpoint that is down for longer loses them, and events that occur while an endpoint is disabled are never delivered. purpleUMe keeps a project's events for 30 days; this job reads them with `events.list` of [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server). The webhook endpoint in the same folder shares the handler and the list of handled event ids, so an event that arrives both ways runs once.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Reading events costs nothing, and neither do webhooks. See [pricing](https://purpleume.com/pricing/) for the calls themselves.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-events-catch-up&project-name=recipe-events-catch-up&repository-name=recipe-events-catch-up&env=PURPLEUME_API_SECRET,CRON_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20random%20CRON_SECRET%20of%20at%20least%2016%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the position and the handled ids, and asks for your API key secret and a `CRON_SECRET`. [`vercel.json`](vercel.json) runs `/api/catch-up` once a day, the most the Hobby plan allows; on the Pro plan, change the schedule to `*/10 * * * *`. Add `PURPLEUME_WEBHOOK_SECRET` when you point a webhook endpoint at `/api/webhook`.

| File | What it does |
| --- | --- |
| [`lib/catch-up.js`](lib/catch-up.js) | `catchUp()`: where to start, `events.list` page by page, each new event through the shared claim, the position |
| [`lib/store.js`](lib/store.js) | The handled ids, the position (`caughtUp`) and a lock: Upstash Redis, or memory on your computer |
| [`lib/handle-event.js`](lib/handle-event.js) | What to do with each event, by either path: put your own work here |
| [`api/catch-up.js`](api/catch-up.js) | `GET` or `POST /api/catch-up`: one run, for Vercel Cron, another scheduler or an operator, with `CRON_SECRET` |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: the live path, verified on the raw body, through the same claim and handler |
| [`server.mjs`](server.mjs) | For your computer and for Railway: catches up on start and every `POLL_INTERVAL_SECONDS`, and serves both routes; `--once` runs once and exits |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`vercel.json`](vercel.json) | The container, the Railway settings and the Vercel cron |

## Run it

You need Node.js 20.6 or later and a purpleUMe account with a project.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-events-catch-up
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET` and catch up once. With nothing read yet, it reads the last 24 hours:

   ```sh
   npm run catch-up
   ```

   Each event is a log line (`[catch-up] participant.joined standup user-42`), and the last line counts them: `"pages":17,"listed":3253,"handled":3253`.

4. Run it as a service, with a `CRON_SECRET` of at least 16 random characters in `.env`:

   ```sh
   npm run dev
   ```

   It catches up at once and then every 5 minutes. Join a room of the same project and leave it, for example with the [quickstart](../quickstart/): the next run handles `room.started`, `participant.joined`, `participant.left` (with the reason) and `room.finished`, and lists the events it had handled before without handling them again. To run it now:

   ```sh
   curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/catch-up
   ```

5. To receive webhooks too, add an endpoint in the dashboard with the address `https://<your address>/api/webhook` (deploy it, or use a tunnel such as [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)), and put its signing secret in `PURPLEUME_WEBHOOK_SECRET`. Events that arrive there show as `[webhook]`, and the catch-up skips them.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-events-catch-up`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `CRON_SECRET`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (and `PURPLEUME_WEBHOOK_SECRET` if you receive webhooks) in the service's variables. The process catches up by itself every `POLL_INTERVAL_SECONDS`; give it a public domain only if it receives webhooks or you call `/api/catch-up` from outside.

## How it works

1. **Reading.** `client.events.list({ since, cursor, limit: 200 })` is `GET /v1/events`. Events come oldest first. Each page has a `nextCursor` that leads to the next page of the same list; it is `null` on the last page, and then the run is done. A run reads at most 25 pages (5,000 events), so a Vercel function finishes in time; the next run continues from there.
2. **The position.** A cursor belongs to the list that returned it, so between runs the position is a time, as the [webhooks docs](https://purpleume.com/docs/webhooks/) describe: `caughtUp` is the `created` time of the newest event the catch-up has read. The next run asks for `since` = `caughtUp` minus 10 minutes. `since` includes events created at that very second, and the look-back also picks up an event stored a little after its `created` time. With nothing read yet, a run starts 24 hours back; a position older than the 30 days events are kept starts at the oldest event.
3. **Each event once.** `handleOnce` claims the event id with one atomic `SET ... NX` before calling the handler, and marks it done after. Events the webhook endpoint or an earlier run handled are listed but skipped. If the handler throws, the id is released and the run stops before moving `caughtUp` past that page; the next run reads the page again and skips what is done.
4. **The webhook path.** `POST /api/webhook` verifies `Purpleume-Signature` on the raw body (400 when it does not match), then goes through the same `handleOnce` and answers 200, or 500 so that purpleUMe retries. A webhook does not move `caughtUp`: an event missed before it must still be read.
5. **One run at a time.** A run takes a lock (`SET ... NX EX 300`) and lets it go when it ends; a second run that starts meanwhile answers `skipped`. The lock runs out after 5 minutes if a process dies holding it.
6. **The count.** Each run logs `{"event":"catch_up","listed":...,"handled":...}`. With webhooks working, `handled` stays near 0; a run that handles many events means deliveries are not arriving.

## Before you go live

- **Keep the ids with your data.** Here the handler only logs. When it writes to your database, put the handled id in the same transaction as the work (see [recipe-webhook-dedupe](../recipe-webhook-dedupe/#with-a-database)), so the work and its record commit together.
- **How late is late.** An event that only reaches you through the catch-up is up to one interval late: a day with the Hobby cron, 10 minutes with `*/10`, 5 minutes with `server.mjs`. For things that must happen within a second, such as removing someone after `moderation.flagged`, receive webhooks and keep this as the second path.
- **Redis.** On Vercel each request can run in another instance, so the position, the ids and the lock must be in Redis; the functions answer 500 without it. With memory, `server.mjs` starts again from the last 24 hours after a restart, and handles those events again.
- **Older than 30 days.** Events are kept for 30 days. A job that is stopped for longer cannot recover what happened before that.
- **Personal data.** Events carry identities, names and token metadata. Decide how long your logs and your database keep them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET ...` or `Set CRON_SECRET ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `catch-up failed: unauthorized` | The key was revoked, or belongs to another project |
| `401` from `/api/catch-up` | The `Authorization: Bearer` header is not `CRON_SECRET`. On Vercel, set `CRON_SECRET` in the project so the cron sends it |
| `handled` is 0 every time | Nothing happened in the project since the last run; join a room of the same project |
| `{"skipped":"another run is in progress"}` | A run was still going; try again in a moment. After a crash, the lock runs out within 5 minutes |
| `Add an Upstash Redis database to the project` | On Vercel, add one under **Storage**, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| The webhook route answers 400 | The signing secret does not match the endpoint, or something between purpleUMe and the function changed the body |

## Test

```sh
npm test
```

runs the catch-up against a fake events API that pages two events at a time: the first run (the last 24 hours, following the cursor), the next run from the saved position with a late event picked up and nothing handled twice, an event that came by webhook skipped while one missed before it is read, a handler that fails and is tried again, the lock, the 30-day limit, the webhook route with signed, repeated and wrongly signed deliveries, and the `/api/catch-up` route with and without `CRON_SECRET`. No request goes to purpleUMe.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
