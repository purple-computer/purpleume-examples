# Random video chat with Express

Strangers are paired one to one for a video call, with text chat, a Next button and a Report button, on one Express server. The server holds the waiting line in memory and answers each match request when a partner turns up (long polling); a plain JavaScript page joins with the browser SDK. purpleUMe checks every video and blurs or hides what it flags, and the server removes whoever is flagged or reported and keeps them out of matching for a day.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: `POST /api/match` (long polling), `/api/token`, `/api/leave`, `/api/report`, `POST /webhooks/purpleume`, the page and `GET /healthz` |
| [`queue.mjs`](queue.mjs) | The waiting line, the current calls, who just talked, and bans, in memory |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page: rules and camera check, Start, Next, Report, Stop and the chat, with `@purpleume/rtc` |
| [`test/`](test) | Tests of the line and of the routes, with a made-up secret and a fake REST client |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-express
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, accept the rules in both, and press **Start**. The two are paired. Open a third window (another browser, or another private window profile) to see Next pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `random-chat-express/render.yaml`. Render asks for the secrets, builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `random-chat-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `TRUST_PROXY=1` in the service's variables (and `PURPLEUME_WEBHOOK_SECRET` for the webhook), keep one replica, and give it a public domain.

## How it works

1. **Long polling.** The page posts to `/api/match`. When nobody is waiting, Express keeps the response open for up to 25 seconds; when a second visitor arrives, the server makes a room name (`rc-<uuid>`) and answers both open requests at once, each with its own token for that room. After 25 seconds alone, the answer is `waiting` and the page asks again. A request whose browser went away leaves the line.
2. **Identity.** Each visitor gets a random id in an HttpOnly cookie. The server decides the room and the identity; the browser sends neither. The identity in the room is an HMAC of the cookie value, so the other person, who sees it, cannot act as you.
3. **The token.** `new AccessToken({ apiSecret }).mint({ room, identity, ttl: 600, grants, moderation: true })` with `publish`, `subscribe`, the sources camera and microphone, and `message: true` for the chat. `moderation: true` turns moderation on for both, whatever the project's default. When the SDK reconnects, `getToken` posts to `/api/token`, which signs again only for the visitor's current call.
4. **The page.** `public/app.js` imports `/rtc.js`, which the server serves from `node_modules/@purpleume/rtc/dist/index.js`: the SDK's ES module build has no imports of its own, so no bundler is needed. It calls `Room.connect(token, { getToken, messages: true })`, publishes the camera and microphone, shows the other person's video on `trackSubscribed`, and searches again on `participantLeft`.
5. **Chat.** Lines are sent with `room.sendMessage(text, { topic: 'chat' })` and arrive as `message` events on the other side.
6. **Next.** The page leaves the room, tells `/api/leave`, and searches again. Two people who just talked are not paired again for five minutes.
7. **Report.** The server knows who the visitor was paired with, so the browser sends nothing. The server bans that person from matching for a day (by id, and by IP address when it is known), then removes them from the room with `participants.remove(room, identity, { ban: true })`. Their page shows that they were removed.
8. **Webhook.** The route is mounted with `express.raw()` before `express.json()`, because the signature covers the exact bytes. `verifyWebhook` checks it, repeated event ids are skipped, and `moderation.flagged` removes and bans the flagged person in the same way as a report.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the server (Render or Railway above), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Put its signing secret (`whsec_...`) in `PURPLEUME_WEBHOOK_SECRET` and restart.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **One process.** The waiting line, the open match requests, the calls and the bans live in one Node process's memory, and are lost on restart. Run a single instance; before you scale out to a cluster or several machines, move them to Redis (the [random-chat](../random-chat) example has a Redis store), because two processes would each hold half the line.
- **Timeouts.** Set the timeouts of your proxy and load balancer above 25 seconds, or lower `HOLD_MS` in `app.mjs`.
- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The checkbox on the first page is a placeholder. Video moderation does not read chat, listen to audio or estimate age.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. For strangers on camera, set the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) to `closed`, or move to a paid plan.
- **Your rule for flagged video.** This example removes anyone who is flagged. Change the webhook route in `app.mjs` if your service needs a different rule, for example only for the `block` action.
- **Limits.** `express-rate-limit` allows 120 requests a minute per IP address on `/api`. Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then bans by IP address work and the cookie is marked `Secure`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| Matched, then "The other person did not connect" | The other page closed or could not join within 15 seconds; searching starts again |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; restart the server to clear it on your computer |
| The match request fails after about 30 seconds behind a proxy | The proxy closes held requests. Raise its timeout above 25 seconds |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the signing secret of that endpoint, and that nothing in front of the server re-encodes the body |
| `this site reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a made-up secret: pairing, the hold time, leaving and repeated requests, who just talked, bans, the identity and grants in the tokens, `/api/token` for the current call only, Report and the webhook signature, with the REST client replaced by a fake. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
