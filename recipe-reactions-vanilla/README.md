# Emoji reactions in a plain JavaScript video call

A row of six reactions under the video. Click one, or press 1 to 6, and the emoji rises over your tile on every screen in the room for two seconds. Each reaction is a tiny room message on the `reactions` topic. One HTML page with the browser SDK from a CDN, and a small token function.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reactions-vanilla&project-name=recipe-reactions-vanilla&repository-name=recipe-reactions-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/reactions.js`](public/reactions.js) | The six reactions, the payload format, the check on what arrives, and the per-sender cooldown |
| [`public/index.html`](public/index.html) | The page: joins with `messages: true`, sends a reaction on click or key press, floats the emoji over the sender's tile |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reactions-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Click a reaction, or press 1 to 6, in one window and watch the emoji rise over that person's tile in the other. Use headphones or mute the speakers, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-reactions-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Messages on.** The token has the `message` grant, and the page connects with `Room.connect(token, { getToken, messages: true })`. The buttons are enabled while `room.messagesState` is `open`.
2. **Sending.** One click listener on the row (and one `keydown` listener for 1 to 6, ignored while a text field has focus) calls `room.sendMessage('{"r":"clap"}', { topic: 'reactions' })`. Your own messages do not come back to you, so the page floats your emoji over your own tile at once, without waiting for the network.
3. **Receiving.** On each `message` event with the `reactions` topic, `parseReaction` accepts only the six codes in `reactions.js`. The emoji drawn on screen comes from that table, never from the payload, and goes in with `textContent`.
4. **The animation.** A `<span>` with a CSS `@keyframes` animation is added to the sender's tile, found in a `Map` from identity to tile. `animationend` removes it from the page. With "reduce motion" set in the system, the emoji fades in place instead.
5. **Too many.** Each page sends at most one reaction every 600 ms, and each page also drops reactions from one sender that come faster than that, so a modified page cannot fill everyone's screen. If the server still finds this page sending too much, `rateLimited` fires and the buttons are greyed out for `retryAfterMs`.
6. **Leaving.** `participantLeft` removes the tile from the map, so later reactions from that identity have nowhere to land.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Message limits.** Each participant may send 20 messages a second (bursts of 40), and a room 100 a second together with your server's messages. A crowded room where everyone reacts at once reaches the room limit sooner than a single sender; keep the cooldown, or make it longer for large rooms. The limits are in the [messages docs](https://purpleume.com/docs/messages/#limits).
- **People without video.** A participant with the camera off has no tile here, so their reactions are not drawn. Give every participant a tile, as [`recipe-grid-layout-vanilla`](../recipe-grid-layout-vanilla/) does, if that matters to you.
- **The request limit.** The token limit is counted in memory. On Vercel each instance counts for itself. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| The reaction buttons stay greyed out | Messages are not open. Check that the token has `message: true` and that the page connects with `messages: true` |
| Your emoji shows, the other window shows nothing | The other page has no tile for you yet (your camera is still starting), or its messages were reconnecting. Try again |
| Keys 1 to 6 do nothing | Click on the page first, outside the fields, so the page has the keyboard |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, the `message` grant, seats, the request limit) and of the reactions (the payload format, refusing unknown codes and markup, keys, the per-sender cooldown). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
