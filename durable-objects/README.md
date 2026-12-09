# A random chat matching queue in a Cloudflare Durable Object

Random video chat needs one place that knows who is waiting. Here that place is one Cloudflare Durable Object, `MatchQueue`. Browsers open a WebSocket to the Worker, which hands it to the object; the object pairs the two visitors who have waited longest, gets a purpleUMe token for each from `POST /v1/tokens` and sends both the new room over the socket. The page joins the call with the browser SDK. Report removes the other person from the call with a ban and keeps them out of the queue for a day, and a `moderation.flagged` webhook does the same without waiting for a report.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

This example is the matching part of [`random-chat`](../random-chat/) on Cloudflare: there is no text chat, and no per-request rate limits (use a Cloudflare rate limiting rule).

| File | What it does |
| --- | --- |
| [`src/match-queue.ts`](src/match-queue.ts) | The Durable Object: waiting sockets (hibernation API), pairing, recent pairs, bans, tokens for reconnects, reports |
| [`src/index.ts`](src/index.ts) | The Worker: the visitor cookie, the WebSocket upgrade, `/api/token`, `/api/report`, the webhook, `/healthz` |
| [`src/purpleume.ts`](src/purpleume.ts) | `POST /v1/tokens` and the participant removal with `ban=true`, with `fetch` |
| [`src/visitor.ts`](src/visitor.ts) | The visitor's identity in a cookie with an HMAC |
| [`src/verify.ts`](src/verify.ts) | The webhook signature with `crypto.subtle` |
| [`public/index.html`](public/index.html) | The page: Start, Next, Report, Stop; joins with `@purpleume/rtc` from a CDN |
| [`wrangler.jsonc`](wrangler.jsonc) | The Durable Object binding and its migration, the static assets, `ROOM_PREFIX` |
| [`test/queue.test.ts`](test/queue.test.ts) | Tests in workerd: pairing, self and repeat pairs, tokens, reports, bans, the webhook |

## Run it

You need Node.js 20.9 or later and a purpleUMe account. Running on your computer needs no Cloudflare account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.dev.vars` file, which Wrangler reads on your computer:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/durable-objects
   npm install
   cp .env.example .dev.vars
   ```

3. Put the secret in `.dev.vars` as `PURPLEUME_API_SECRET`, then start the Worker:

   ```sh
   npm run dev
   ```

4. Open http://localhost:8787 in a normal window and in a private window, and press **Start** in both. Use headphones or mute the speakers, or the two windows will feed back.

On your computer the Durable Object keeps its storage in `.wrangler/state`. Both windows have the same IP address there, so after a Report both are kept out of the queue; delete `.wrangler/state` to start again.

### On Cloudflare

```sh
npx wrangler login
npx wrangler secret put PURPLEUME_API_SECRET
npx wrangler deploy
```

The page is then at `https://durable-objects.<your subdomain>.workers.dev`. Durable Objects with SQLite storage are part of the Workers Free plan.

## How it works

1. **One queue.** The Worker gets the object with `idFromName('world')`, so every visitor in the world reaches the same instance. A Durable Object handles one event at a time, so two visitors arriving together are never both paired with a third.
2. **Identity.** `POST /api/visitor` gives the browser a cookie with a random identity and an HMAC, so the page cannot pick someone else's. The Worker reads the identity from the cookie and passes it, with the visitor's IP address, to the object. The browser never sends a room or an identity.
3. **Waiting.** The object accepts the socket with `ctx.acceptWebSocket` and keeps the identity, the IP and the time it arrived in the socket's attachment. With the hibernation API, the object can leave memory while people wait, and the sockets stay open; keep-alive pings are answered by `setWebSocketAutoResponse` without waking it.
4. **Pairing.** On each new socket, the object sorts the waiting sockets by arrival and takes the first two who are different visitors and have not met in the last 10 minutes. It marks both as pairing before any request goes out, stores the pair under the new room name (`chat-` and a UUID), calls `POST /v1/tokens` twice with the API key secret as a Bearer header, sends each socket its room and token, and closes it.
5. **Tokens.** Each token is for that room and that identity only, with the grants written out (camera and microphone, no messages), `moderation: true` and 10 minutes to join. When the SDK reconnects, `getToken` posts to `/api/token`, and the object gives a new token only to the two identities of that pair.
6. **Report.** The page sends the room. The object finds the other identity of the pair, bans it from the queue for a day (and its IP address), then removes it from the room with `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`. The reported person's page shows that they were removed, and the queue answers `banned` when they try again.
7. **Webhook.** With a webhook endpoint set up, a signed `moderation.flagged` event bans and removes the flagged identity in the same way. The signature is checked with `crypto.subtle` on the raw body.
8. **Cleaning up.** Bans, pairs and recent pairs are stored with an expiry time; an alarm runs once an hour while anything is stored and deletes what has expired.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the Worker, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://durable-objects.<your subdomain>.workers.dev/webhooks/purpleume` and the event `moderation.flagged`.
3. Store its signing secret (`whsec_...`): `npx wrangler secret put PURPLEUME_WEBHOOK_SECRET`.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The sentence above the Start button is a placeholder.
- **Reports.** Keep reports in a database (D1, or the object's own storage), review them, and answer appeals. Here they only go to the log.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes. For strangers on camera, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **IP bans.** People behind the same network address (a school, a mobile carrier) share a ban. Decide whether that is what you want, or ban by identity only.
- **Rate limits.** Put a [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) on `/api/*`, and set a spending limit in the purpleUMe dashboard.
- **When one queue gets busy.** A single object is enough for a small or medium service. For more, give each language or interest its own object (`idFromName('world-ja')`); pairing inside each stays lock-free.
- **The secret.** It lives in Worker secrets only: never in `wrangler.jsonc`, a page or a log.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Put the secret in `.dev.vars` and restart `npm run dev`; on Cloudflare, `npx wrangler secret put PURPLEUME_API_SECRET` |
| `Could not start the call. Try again.` | `POST /v1/tokens` failed: check that the secret is complete and that the key has not been revoked; `npx wrangler tail` shows the status |
| Both windows stay at "Looking for someone..." | Use a private window for the second one: two tabs of the same window are the same visitor, and a visitor is never paired with themselves. Two people who just met wait 10 minutes for each other |
| `You were reported and cannot use the chat for a while.` | On your computer, delete `.wrangler/state` and restart |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests in workerd, the runtime of Cloudflare Workers, with [`@cloudflare/vitest-plugin`](https://developers.cloudflare.com/workers/testing/vitest-integration/), with the purpleUMe REST API stubbed: two visitors paired with a token each for the same new room (and what each token request contains), no pairing with yourself or with the person you just met, both told when the tokens fail, the queue refused without the cookie, with a changed cookie or from another site, tokens only for the pair, a report removing the peer with `ban=true` and keeping them out (also with a new cookie from the same IP), a signed `moderation.flagged`, and the alarm. `npm run typecheck` checks the types.

More: [documentation](https://purpleume.com/docs/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
