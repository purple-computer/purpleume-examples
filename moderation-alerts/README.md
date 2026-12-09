# Moderation alerts in Slack or Discord, in Node.js

A webhook endpoint that turns purpleUMe moderation events into messages in the channel where your moderators already are. When moderation flags a video track, the message gives the room, the participant's identity, the category, the score, the action that was taken and a link to that room in your own admin page. Flags of the category `sexual` can go to a restricted channel of their own, a noisy room becomes one message per window with a count, and staff also hear when moderation is unavailable, recovers, is paused or resumes. The endpoint verifies each delivery on its raw body and handles each event id once; after an outage, `catch-up.mjs` reads the missed events from `GET /v1/events`.

**Webhooks cost nothing,** and neither does reading events. Moderation itself bills moderation minutes; see [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=moderation-alerts&project-name=moderation-alerts&repository-name=moderation-alerts&env=PURPLEUME_WEBHOOK_SECRET,ALERT_WEBHOOK_URL&envDescription=The%20signing%20secret%20of%20your%20webhook%20endpoint%20(whsec_...)%20and%20the%20incoming%20webhook%20URL%20of%20a%20Slack%20or%20Discord%20channel&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the handled ids and the room windows, and asks for the endpoint's signing secret and the channel's incoming webhook. Add `ALERT_WEBHOOK_URL_SEXUAL` and `ADMIN_ROOM_URL` in the project's environment variables afterwards if you want them. On Vercel, `api/webhook.js` is a function.

| File | What it does |
| --- | --- |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: raw body, signature, claim the event id, handle, mark done |
| [`lib/alerts.js`](lib/alerts.js) | `handleEvent`: which channel, the room window, the text of each event, the Slack and Discord formats, the post |
| [`lib/store.js`](lib/store.js) | The handled ids and the room windows: Upstash Redis, or memory on your computer |
| [`catch-up.mjs`](catch-up.mjs) | After an outage: reads the moderation events of the last hours from `GET /v1/events` and posts the ones not handled yet |
| [`server.mjs`](server.mjs) | For your computer and for Railway: calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, a Slack or Discord channel, and for real deliveries a public `https://` address: deploy it, or run a tunnel such as [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/) or [ngrok](https://ngrok.com/) to your computer.

1. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/moderation-alerts
   npm install
   cp .env.example .env
   ```

2. Create the channel's incoming webhook: in Slack an [incoming webhook](https://api.slack.com/messaging/webhooks) (`https://hooks.slack.com/services/...`), in Discord **Edit Channel > Integrations > Webhooks** (`https://discord.com/api/webhooks/...`). Put it in `.env` as `ALERT_WEBHOOK_URL`.
3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint with the address `https://<your address>/api/webhook`, subscribed to the `moderation.*` events and `webhook.test` (or to every event). Copy its signing secret (`whsec_...`) into `.env` as `PURPLEUME_WEBHOOK_SECRET`.
4. Start the server:

   ```sh
   npm run dev
   ```

5. Send a test event from the dashboard. The channel shows **purpleUMe webhook test**. A real flag arrives when moderation flags video in one of your rooms; moderation has to be on, in the project's settings or with `moderation: true` in the tokens. To see a flag message now, send yourself a signed one, as the tests do:

   ```sh
   node --env-file=.env --input-type=module -e "
   import { signWebhook } from '@purpleume/server';
   const raw = JSON.stringify({ id: 'evt_try_1', type: 'moderation.flagged', created: Math.floor(Date.now() / 1000), region: 'global', project: 'prj_try', apiVersion: '2026-11-01',
     data: { incidentId: 'inc_try_1', room: { name: 'call-1' }, participant: { identity: 'sam' }, track: { kind: 'video', source: 'camera' }, category: 'violence', score: 0.87, action: 'block' } });
   const res = await fetch('http://localhost:3000/api/webhook', { method: 'POST', headers: { 'Purpleume-Signature': signWebhook(raw, process.env.PURPLEUME_WEBHOOK_SECRET) }, body: raw });
   console.log(res.status, await res.text());"
   ```

   The message reaches the channel. Run the same command again: the answer says `duplicate` and nothing is posted.

To post the flags of the last 24 hours that the endpoint missed, put an API key secret (`pum_sk_...`) in `PURPLEUME_API_SECRET` and run:

```sh
node --env-file=.env catch-up.mjs 24
```

| Variable | |
| --- | --- |
| `PURPLEUME_WEBHOOK_SECRET` | The endpoint's signing secret |
| `ALERT_WEBHOOK_URL` | The channel for every alert |
| `ALERT_WEBHOOK_URL_SEXUAL` | Optional: a restricted channel for flags of the category `sexual` |
| `ADMIN_ROOM_URL` | Optional: your admin page for a room, with `{room}` where the name goes |
| `ROOM_ALERT_WINDOW_SECONDS` | Optional: how long further flags of a room are only counted after a message, 300 by default |
| `ALERT_FORMAT` | Optional: `slack`, `discord` or `text`; told from the URL when unset. `slack` suits Mattermost and other Slack-compatible tools |
| `PURPLEUME_API_SECRET` | For `catch-up.mjs` only |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Where the ids and windows are kept; required on Vercel |

### On Railway

Create a service from your copy of this repository and set its root directory to `moderation-alerts`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_WEBHOOK_SECRET`, `ALERT_WEBHOOK_URL`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in the service's variables (and the optional ones), give it a public domain, and use `https://<domain>/api/webhook` as the endpoint address. `catch-up.mjs` is in the image: run it from Railway's shell or as a cron service with `node catch-up.mjs 24`.

## How it works

1. **The signature.** `verifyWebhookRequest(raw, request.headers, secret)` checks the `Purpleume-Signature` header against the exact bytes that arrived, and that its time is within 5 minutes, then parses the event. A delivery that fails gets `400` and touches nothing.
2. **Once per event.** `SET moderation-alerts:event:<id> processing NX EX 60` succeeds for exactly one caller, so a retried or resent delivery, which keeps its `id`, cannot post twice. After the post, the id is kept as `done` for 30 days. `catch-up.mjs` claims ids the same way, so it skips what the endpoint already posted.
3. **The channel.** A `moderation.flagged` with `data.category` `sexual` goes to `ALERT_WEBHOOK_URL_SEXUAL` when it is set; everything else to `ALERT_WEBHOOK_URL`.
4. **The room window.** The first flag of a room opens a window (`SET ... NX EX 300`) and is posted. Flags of that room inside the window are counted and answered `held`. The first flag after the window is posted with "Also 4 more flag(s) in this room since the last message." The other moderation events are always posted.
5. **The message.** Slack gets a `blocks` section with the link as `<url|Open in the admin page>`, Discord an embed, red when the action did something (`blur`, `block`, `disconnect`) and indigo for `notify`. Room names and identities come from your users: for Slack `<`, `>` and `&` are escaped, for Discord `allowed_mentions` is empty, so neither can ping the channel.
6. **Failures.** A Slack or Discord answer of 429 with `Retry-After` of 2 seconds or less is waited out once. Any other failure releases the id (and the room window) and the endpoint answers `500`; purpleUMe retries the delivery and the retry posts it.
7. **Other events.** Every other type is accepted with `200` and ignored, so the endpoint can share a subscription with the rest of your webhooks.

## Before you go live

- **The message is a pointer.** Decide in your admin page whether to remove, ban or ignore, where the decision is logged; see [moderation-admin](../moderation-admin/). Keep identities free of personal data such as email addresses, since chat history keeps them.
- **Who sees it.** Keep the restricted channel to the people who review flagged video. The message carries no picture: purpleUMe stores no frames.
- **Missed deliveries.** An endpoint that fails for about a day, or is disabled, does not get those events later. Run `catch-up.mjs` after an outage, or on a schedule; events are kept 30 days.
- **Redis.** On Vercel each request can run in another instance, so the ids and windows must be in Redis; the function answers 500 without it. With memory, `server.mjs` forgets them when it restarts, and `catch-up.mjs` cannot tell what the endpoint posted.
- **The window.** It is per room for the whole project. A long window keeps the channel quiet but hides a second participant flagged in the same room until the window ends; the count says so.
- **What moderation covers.** Video only, in three categories. It does not detect child sexual abuse material, and reports about chat or audio have to come from your users.
- **Answer within 10 seconds.** The post gives up after 4 seconds.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET on the server` | Add the value to `.env` or to the project's environment variables, and restart |
| `not posted, ALERT_WEBHOOK_URL is not set` | Set the channel's incoming webhook |
| `Rejected a delivery: mismatch` | The secret is not this endpoint's, or something between purpleUMe and the function changed the body. Copy the secret again |
| `Rejected a delivery: expired` | The server's clock is off by more than 5 minutes. Sync it |
| `Add an Upstash Redis database to the project` | On Vercel, add one under **Storage**, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `Could not handle ...: slack answered 404` or `discord answered 401` | The incoming webhook URL is wrong or was deleted. purpleUMe retries the delivery; fix the address in the meantime |
| No message for a flag you saw in the app | The room's window is open: the answer was `held`, and the next message counts it |
| `catch-up.mjs` says 0 events | No moderation events in that period, or `PURPLEUME_API_SECRET` belongs to another project |

## Test

```sh
npm test
```

runs the endpoint with locally signed deliveries and a fake channel: a flag becomes one Slack message with the room, identity, score, action and admin link, a repeated delivery posts nothing, `sexual` goes to the restricted channel in the Discord format, a noisy room is held to one message per window and the next one reports the count, a failing channel releases the id and the window for the retry, unavailability, recovery and a pause are posted, `webhook.test` reaches the channel while other types are ignored, an identity cannot ping the channel, a short 429 is waited out, and a wrong secret, a reformatted body, an old timestamp or a missing header gets `400` before anything runs. No request goes to purpleUMe.

More: [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/), [REST API](https://purpleume.com/docs/api/).
