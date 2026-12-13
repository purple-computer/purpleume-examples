# Random video chat with moderation in Remix (React Router)

Strangers are paired one to one for a video call, with text chat, a Next button and a Report button. purpleUMe checks every video and blurs or hides what it flags; this application removes whoever is flagged or reported and keeps them out of matching for a day. The same app in Next.js is [`random-chat`](../random-chat/).

Remix 2 continued as React Router: its framework mode is what the Remix team recommends for new React apps, and Remix 2 apps upgrade to it. This example uses React Router 8 in framework mode. Each server endpoint is a resource route: a route module with an `action` and no component.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-chat-remix&project-name=random-chat-remix&repository-name=random-chat-remix&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the queue, and asks for one value: your API key secret. On Vercel, the actions run as functions. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/chat.tsx`](app/chat.tsx) | Searching, the call, Next, Report and the text chat, with `@purpleume/rtc` |
| [`app/routes/api.match.ts`](app/routes/api.match.ts) | `POST /api/match`: puts the visitor in the queue, and answers with a token once they are paired |
| [`app/routes/api.report.ts`](app/routes/api.report.ts) | `POST /api/report`: removes the person the visitor is talking to, and bans them from matching |
| [`app/routes/api.token.ts`](app/routes/api.token.ts), [`app/routes/api.leave.ts`](app/routes/api.leave.ts) | A fresh token for the current match (`getToken`), and leaving the queue and the match |
| [`app/routes/api.webhooks.purpleume.ts`](app/routes/api.webhooks.purpleume.ts) | `POST /api/webhooks/purpleume`: removes and bans whoever moderation flags (optional) |
| [`app/lib/chat.server.ts`](app/lib/chat.server.ts) | The token, the visitor's identity, the store and the request limits, on the server only |
| [`app/lib/memory-store.ts`](app/lib/memory-store.ts), [`app/lib/redis-store.ts`](app/lib/redis-store.ts) | The queue: in memory in one server process, in Redis on Vercel |
| [`app/routes/healthz.ts`](app/routes/healthz.ts) | `GET /healthz` for the platform's health check |
| [`server.mjs`](server.mjs) | The production server: the static files and React Router, behind a proxy that ends HTTPS |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-remix
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, accept the rules in both, and press Start. The two are paired. Open a third window (another browser, or another private window profile) to see Next pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

On your computer the queue is kept in memory, so it is empty again when the server restarts. Nothing else is needed. `npm run build` and `npm start` run the production server on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `random-chat-remix/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. One instance keeps the queue in memory; with more than one, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` so that they share it.

## How it works

1. **Matching.** The page asks `/api/match` once a second. The first person waits; the next one is paired with them, and the server makes a new room name for the two of them (`random-<uuid>`; `PURPLEUME_ROOM_PREFIX` changes the start when several apps share one project). Both get a token for that room and nothing else. In Redis this is one Lua script, so two people arriving at the same moment never end up in a room of three.
2. **Identity.** Each visitor gets a random id in a cookie. The server decides the room and the identity; the browser never sends either. The secret is read only in `.server.ts` modules, which React Router keeps out of the browser bundle. The identity is an HMAC of the cookie value, not the value itself: the other person sees the identity, and the cookie value would let them act as you.
3. **Next.** The page leaves the room, tells `/api/leave`, and searches again. When the other person leaves, the page searches again by itself. Two people who just talked are not paired again for five minutes.
4. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
5. **Chat.** Messages go through `room.sendMessage` on the `chat` topic. Right after the message channel opens, a send can still fail with `not_connected`, so the page tries again twice before it shows an error.
6. **Report.** The server already knows who the visitor is talking to, so the browser sends nothing. The server bans that person from matching for a day (by id, and by IP address when it is known), then removes them from the room with `participants.remove(..., { ban: true })`.
7. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes and bans the flagged person in the same way, without waiting for a report. `moderation.paused` and `moderation.resumed` go to the log.
8. **Limits.** Every endpoint counts requests per visitor and per IP address, so one client cannot drain the queue or your allowance.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application (the button above), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the project's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The checkbox on the first page is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes. The page shows a notice meanwhile. For strangers on camera, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example removes anyone who is flagged. Change [`app/routes/api.webhooks.purpleume.ts`](app/routes/api.webhooks.purpleume.ts) if your service needs a different rule, for example only for the `block` action.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **IP addresses.** On Vercel and Render the visitor's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage in the project, and deploy again |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; restart the server to clear it on your computer |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this site reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm run typecheck
npm test
```

runs the tests of the in-memory queue (pairing, Next, leaving, bans and the request limits) and of the resource routes: two visitors get tokens for the same room with their own identities and the written-out grants, a report removes and bans only the paired peer, and a webhook removes the flagged participant only with a valid signature over the exact body. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
