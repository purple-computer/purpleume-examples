# Video support widget with Express

A site owner pastes one `<script>` tag into their pages, and a **Talk to us on video** button appears in the bottom right corner. A visitor who presses it waits in a queue; an agent sees them in a separate console, answers, and the two talk on camera. Each visitor gets a room of their own. This is the [support-widget](../support-widget) example on one Express server: the same widget and console, with the routes in `app.mjs` and CORS from the `cors` middleware.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these calls a month during the beta** (a visitor and an agent, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: the widget's routes under `/api/visitor` (origin check and CORS), the console's routes under `/api/agent` (passcode cookie), the tokens, hanging up, the files and `GET /healthz` |
| [`tickets.mjs`](tickets.mjs) | The queue, in memory |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/widget.js`](public/widget.js) | The widget: the button and the call panel in a shadow root, the queue, and the call with `@purpleume/rtc` |
| [`public/agent.html`](public/agent.html), [`public/agent.js`](public/agent.js) | The agent console at `/agent`: sign in, the queue, Answer, the call and screen sharing |
| [`public/index.html`](public/index.html) | A demo page that stands for your customer's site |
| [`test/`](test) | Tests of the routes and the queue, with a made-up secret and a fake REST client |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/support-widget-express
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `AGENT_PASSCODE`. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/agent, type your name and the passcode, and sign in.
5. In a private window, open http://localhost:3000. That page stands for your customer's site. Press **Talk to us on video**, then **Start video call**. The visitor appears in the console; press **Answer**.

Use headphones or mute the speakers, or the two windows will feed back.

To try the widget on another site, add the site's origin to `ALLOWED_ORIGINS`, for example `ALLOWED_ORIGINS=http://127.0.0.1:8000`, restart, and put the line from the demo page in that site's HTML.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `support-widget-express/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, `AGENT_PASSCODE` and `ALLOWED_ORIGINS`, builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `support-widget-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `AGENT_PASSCODE`, `ALLOWED_ORIGINS` and `TRUST_PROXY=1` in the service's variables, keep one replica, and give it a public domain.

## Embed it

```html
<script src="https://support.example.com/widget.js" data-label="Talk to us on video" async></script>
```

| Attribute | What it does |
| --- | --- |
| `data-label` | The button's text. Default: `Talk to us on video` |
| `data-title` | The title of the call panel. Default: `Video support` |

The widget finds the server from its own `src`, so the line works on any page of an allowed site. If the site sets a Content Security Policy, add the server's origin to `script-src` and `connect-src`. Inside an `<iframe>`, the iframe needs `allow="camera; microphone; autoplay"`.

## How it works

1. **The button.** `widget.js` draws the button and the panel inside a shadow root, so the site's CSS and the widget's CSS do not touch each other. Nothing else is loaded until the visitor starts a call. Express serves `widget.js` and `/rtc.js` (the SDK's ES module build from `node_modules`, which has no imports of its own) with `Access-Control-Allow-Origin: *`, so other sites can load them.
2. **The queue.** **Start video call** posts the visitor's name and the page they are on to `/api/visitor/call`. The server answers with a ticket and a random key that only this widget holds, and the widget asks `/api/visitor/wait` every 2 seconds with both. A visitor who stops asking for 30 seconds (closed the tab) leaves the queue.
3. **Allowed sites.** Every widget request carries the page's `Origin`, which the page cannot change. A small middleware on `/api/visitor` refuses with 403 any origin that is not in `ALLOWED_ORIGINS` and not this server itself; after it, `cors()` answers the preflight and adds the CORS headers.
4. **Answering.** The console lists the queue every 2 seconds. **Answer** posts to `/api/agent/accept`, which gives the ticket to that agent; Node runs one request at a time, so two agents cannot answer the same visitor. The room is `support-<ticket>`, a new one for each visitor; it starts when the first of the two joins.
5. **Tokens.** The agent gets a token with the answer; the widget gets its own on its next `wait`. Both come from `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl: 600, grants })`, for that room only, with identities the server chose (`agent-...`, `visitor-<ticket>`). The agent's grants allow `camera`, `microphone` and `screen`; the visitor's only `camera` and `microphone`. Each side passes `getToken` to `Room.connect`, so a reconnect gets a new token from the same ticket.
6. **The call.** Both publish the camera and the microphone. Remote video arrives in `trackSubscribed`. The agent can share their screen with `publishScreen`; the widget shows the newest video, so the screen covers the agent's camera while it is shared.
7. **Hanging up.** Either side posts to its `end`. When the call had been answered, the server closes the room with `rooms.close`, which disconnects whoever is still in it, and the ticket is marked ended.

## Before you go live

- **One process.** The queue lives in one Node process's memory and is lost on restart. Run a single instance; before you scale out, move it to Redis (the [support-widget](../support-widget) example has a Redis store, with a Lua script for answering).
- **Agents' sign-in.** `AGENT_PASSCODE` is one passcode for every agent, in place of a real sign-in. Put the console behind your own login (`agentOf` in [`app.mjs`](app.mjs)) and take the agent's identity from your user id.
- **Who may call.** Any visitor of an allowed site can join the queue, 5 times per IP address in 10 minutes. A script outside a browser can send any `Origin`, so the origin check decides which sites can embed the widget; it does not stop a determined caller. If your customers are signed in to their site, have that site's server vouch for them (for example a signed value in a `data-` attribute that your server checks).
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of callers cannot run up your bill.
- **Moderation.** Visitors are strangers to your agents. Turn moderation on in the project, or pass `moderation: true` in the visitor's token in `mint`, if agents should not see what the camera shows unchecked.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then the rate limits count real addresses and the agent's cookie is marked `Secure`.
- **Records.** The queue forgets a call 10 minutes after it ends. Store the visitor, the agent, the page and the time in your own database if you need a history.
- **The secret.** It stays in the server's environment. `widget.js` and the console never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| `Set AGENT_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `Cannot reach the support server from this site` | Add the site's origin (`https://www.example.com`, no path) to `ALLOWED_ORIGINS` and restart |
| No button on the site | Check the `src` of the script tag, and the site's Content Security Policy (`script-src`) |
| `every agent is busy, try again in a few minutes` | 50 people are waiting already. Answer some, or raise `MAX_WAITING` in [`tickets.mjs`](tickets.mjs) |
| `too many requests, slow down` | One IP address started more than 5 calls in 10 minutes. Wait, or change the limit of `/api/visitor/call` in [`app.mjs`](app.mjs) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a made-up secret: allowed and refused origins with their CORS headers, the visitor key, the agents' passcode and cookie, requests from another site with the agent's cookie, one agent per visitor, the tokens' rooms, identities and sources, hanging up, the limit on calls per address, and the queue. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
