# Send messages to a room from a Node.js server

Notices that come from your app, not from a participant: "the session ends in five minutes", a change of speaker, a welcome for whoever just joined. A staff page asks a small Node.js function, which sends the notice into the room with `rooms.sendMessage` of `@purpleume/server`, to everyone or to one identity. A webhook function welcomes each participant on `participant.joined`. The server never joins the room; the call page receives the notices on the same `message` event it would use for chat.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Sending messages costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-server-messages-node&project-name=recipe-server-messages-node&repository-name=recipe-server-messages-node&env=PURPLEUME_API_SECRET,STAFF_PASSCODE,PURPLEUME_WEBHOOK_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20staff%20passcode%20of%20at%20least%2012%20characters%20and%20the%20signing%20secret%20of%20your%20webhook%20endpoint%20(whsec_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for three values: your API key secret, a staff passcode and the webhook signing secret. If you have not added the webhook endpoint yet, put any placeholder there and replace it once the dashboard shows the real one. On Vercel, the pages in `public/` are static files and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/announce.js`](api/announce.js) | `POST /api/announce`: staff only; sends a notice to the room, or to one identity, with `rooms.sendMessage` |
| [`api/webhook.js`](api/webhook.js) | `POST /api/webhook`: checks the signature on the raw body, skips repeats, and on `participant.joined` sends a welcome to that identity only |
| [`lib/notice.js`](lib/notice.js) | The `system` topic and the payload, `{"kind","text"}`, shared by both |
| [`lib/staff.js`](lib/staff.js) | The staff check: the passcode as a Bearer token, a request limit, and purpleUMe's error codes passed on |
| [`api/token.js`](api/token.js) | `POST /api/token`: a guest token; its `message: false` keeps participants from sending, receiving needs no grant |
| [`public/index.html`](public/index.html) | The call page: joins with `messages: true` and lists the notices that arrive on the `system` topic without a sender |
| [`public/staff.html`](public/staff.html) | The staff page: room, text, optional identity, **Send** |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the pages and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-server-messages-node
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `STAFF_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows and join the same room in both. Use headphones or mute the speakers, or the two windows will feed back.
5. Open http://localhost:3000/staff.html, type the staff passcode and click **Send**. Both call windows show the notice. Copy the identity shown in one window into **Only to this identity** and send again: only that window shows it.

The welcome needs purpleUMe to reach `/api/webhook`, so it needs a public address: deploy the folder (or run a tunnel to port 3000), add `https://<your-host>/api/webhook` as an endpoint in the dashboard with the event `participant.joined`, and set `PURPLEUME_WEBHOOK_SECRET` to the `whsec_...` it shows.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-server-messages-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `STAFF_PASSCODE`, `PURPLEUME_WEBHOOK_SECRET` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The call page listens.** It joins with `Room.connect(token, { getToken, messages: true })`. `messages: true` opens the message channel next to the call; without it no `message` event fires. The token says `message: false`, so a participant cannot send, but receiving needs no grant.
2. **The staff check.** The staff page sends the passcode as `Authorization: Bearer ...`. `lib/staff.js` compares it in constant time and allows 60 requests a minute per IP address before anything reaches purpleUMe. The API key secret never leaves the server.
3. **Sending.** `POST /api/announce` calls `purpleume().rooms.sendMessage(room, { topic: 'system', payload, to })`, which is `POST /v1/rooms/{room}/messages`. Without `to` everyone in the room receives it; with `to: [identity]` only that participant. purpleUMe answers `not_found` when nobody is in the room or the identity is not in it; the function passes that on as 404 and nothing is sent.
4. **Telling notices from chat.** A message from your server arrives with no `from`. Any participant may send any topic, so the page shows a `system` message only when `from` is absent, and puts the text in the page as text, never as HTML.
5. **The welcome.** purpleUMe posts `participant.joined` to `/api/webhook`. The function reads the body as bytes, checks it with `verifyWebhookRequest` and the endpoint's secret, and skips an event id it has already handled, since deliveries can repeat. It then sends a `welcome` notice with `to: [participant.identity]`. If that person has left again, the `not_found` is answered 200 so the delivery is not retried; any other failure answers 500 and purpleUMe retries with the same id.

## Before you go live

- **Messages are not stored.** A notice reaches the people whose message channel is open at that moment. Someone who joins a second later, or whose channel is reconnecting (`messagesState` goes to `connecting`), does not get it. Keep anything a newcomer must see, such as the current agenda, in your database and send it from the `participant.joined` handler, as the welcome does.
- **The welcome can arrive before the page listens.** The webhook is sent once the participant has joined; on a slow connection the message channel may open after the welcome went out. For a message that must arrive, let the page fetch it from your server after `messagesState` is `open`.
- **Timed warnings.** For "five minutes left", store each session's end time and run `sendNotice` from a scheduled job (Vercel Cron, Railway's cron, or a queue's delayed job).
- **Repeats across instances.** The list of handled event ids is in memory. On Vercel each instance keeps its own, so a retry that lands on another instance sends the welcome again. Use a shared store, as in [recipe-webhook-dedupe](../recipe-webhook-dedupe/).
- **Limits.** A payload is at most 4096 bytes, `to` takes 1 to 16 identities, and each room takes 100 messages a second including your server's. Above that, `sendMessage` fails with `rate_limited`; see [messages](https://purpleume.com/docs/messages/#limits).
- **Your sign-in.** The passcode stands in for your staff accounts. Check a staff role with your session in `lib/staff.js`, and decide which rooms each staff member may send to.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server`, `Set STAFF_PASSCODE ...` or `Set PURPLEUME_WEBHOOK_SECRET ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `Not sent: staff passcode required` | The passcode is wrong. Type it again |
| `Nobody is in that room (or that identity is not in it)` | Check the room name, or copy the identity again from the call page |
| The staff page says sent, the call page shows nothing | The page joined another room, or joined before you reloaded it with `messages: true`. Leave and join again |
| No welcome | Check the endpoint in the dashboard: its URL, the event `participant.joined`, and its recent deliveries. A `400 invalid signature` there means `PURPLEUME_WEBHOOK_SECRET` is not that endpoint's secret |
| `Not sent: unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait on the call page | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions with a fake `fetch`: the guest token cannot send messages, announcements refuse a missing or wrong passcode before any REST call, an announcement is a `POST /v1/rooms/<room>/messages` on the `system` topic to everyone or to one identity, an empty room answers 404, a delivery with a bad signature is refused, `participant.joined` sends one welcome to that identity and a repeat sends nothing, other events are acknowledged, and a failure answers 500 so the retry sends. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
