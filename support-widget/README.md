# Video support widget for any website

A site owner pastes one `<script>` tag into their pages, and a **Talk to us on video** button appears in the bottom right corner. A visitor who presses it waits in a queue; an agent sees them in a separate console, answers, and the two talk on camera. Each visitor gets a room of their own.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these calls a month during the beta** (a visitor and an agent, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=support-widget&project-name=support-widget&repository-name=support-widget&env=PURPLEUME_API_SECRET,AGENT_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20agent%20console&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the queue, and asks for two values: your API key secret and the agents' passcode. Add `ALLOWED_ORIGINS` afterwards, under the project's environment variables, when you embed the widget on another site.

| File | What it does |
| --- | --- |
| [`public/widget.js`](public/widget.js) | The widget: the button and the call panel in a shadow root, the queue, and the call with `@purpleume/rtc` |
| [`public/agent.html`](public/agent.html), [`public/agent.js`](public/agent.js) | The agent console at `/agent`: sign in, the queue, Answer, the call and screen sharing |
| [`api/visitor/`](api/visitor/) | `call` puts a visitor in the queue, `wait` answers "waiting" or a token, `end` leaves the queue or hangs up |
| [`api/agent/`](api/agent/) | `session` signs agents in, `queue` lists who is waiting, `accept` answers one, `token` and `end` |
| [`lib/server.js`](lib/server.js) | The origin check (CORS), the agents' passcode sign-in, and the tokens, with `@purpleume/server` |
| [`lib/memory-store.js`](lib/memory-store.js), [`lib/redis-store.js`](lib/redis-store.js) | The queue: in memory in one process, in Redis on Vercel |
| [`server.mjs`](server.mjs) | For your computer, Render and Docker: serves `public/` and runs the same files of `api/` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/support-widget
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

On your computer the queue is kept in memory, so it is empty again when the server restarts. Nothing else is needed.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `support-widget/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, `AGENT_PASSCODE` and `ALLOWED_ORIGINS`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. One instance keeps the queue in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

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

1. **The button.** `widget.js` draws the button and the panel inside a shadow root, so the site's CSS and the widget's CSS do not touch each other. Nothing else is loaded until the visitor starts a call.
2. **The queue.** **Start video call** posts the visitor's name and the page they are on to `/api/visitor/call`. The server answers with a ticket and a random key that only this widget holds, and the widget asks `/api/visitor/wait` every 2 seconds with both. A visitor who stops asking for 30 seconds (closed the tab) leaves the queue.
3. **Allowed sites.** Every widget request carries the page's `Origin`, which the page cannot change. The server answers it, with CORS headers, only for the origins in `ALLOWED_ORIGINS` and for its own pages; the browser blocks the answer for any other site.
4. **Answering.** The console lists the queue every 2 seconds. **Answer** posts to `/api/agent/accept`, which gives the ticket to that agent in one step (one Lua script in Redis), so two agents cannot answer the same visitor. The room is `support-<ticket>`, a new one for each visitor; it starts when the first of the two joins.
5. **Tokens.** The agent gets a token with the answer; the widget gets its own on its next `wait`. Both are for that room only, with identities the server chose (`agent-...`, `visitor-<ticket>`). The agent's token allows `camera`, `microphone` and `screen`; the visitor's only `camera` and `microphone`. Each side passes `getToken` to `Room.connect`, so a reconnect gets a new token from the same ticket.
6. **The call.** Both publish the camera and the microphone. Remote video arrives in `trackSubscribed`. The agent can share their screen with `publishScreen`; the widget shows the newest video, so the screen covers the agent's camera while it is shared.
7. **Hanging up.** Either side posts to its `end`. When the call had been answered, the server closes the room with `rooms.close`, which disconnects whoever is still in it, and the ticket is marked ended.

## Before you go live

- **Agents' sign-in.** `AGENT_PASSCODE` is one passcode for every agent, in place of a real sign-in. Put the console behind your own login (`agentOf` in [`lib/server.js`](lib/server.js)) and take the agent's identity from your user id.
- **Who may call.** Any visitor of an allowed site can join the queue, a few times per IP address. A script outside a browser can send any `Origin`, so the origin check decides which sites can embed the widget; it does not stop a determined caller. If your customers are signed in to their site, have that site's server vouch for them (for example a signed value in a `data-` attribute that your server checks).
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of callers cannot run up your bill.
- **Moderation.** Visitors are strangers to your agents. Turn moderation on in the project, or pass `moderation: true` in the visitor's token in `mint`, if agents should not see what the camera shows unchecked.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Records.** The queue forgets a call 10 minutes after it ends. Store the visitor, the agent, the page and the time in your own database if you need a history.
- **The secret.** It stays in the server's environment. `widget.js` and the console never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Set AGENT_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage in the project, and deploy again |
| `Cannot reach the support server from this site` | Add the site's origin (`https://www.example.com`, no path) to `ALLOWED_ORIGINS` and restart or deploy again |
| No button on the site | Check the `src` of the script tag, and the site's Content Security Policy (`script-src`) |
| `every agent is busy, try again in a few minutes` | 50 people are waiting already. Answer some, or raise `MAX_WAITING` in [`lib/store.js`](lib/store.js) |
| `too many requests, slow down` | One IP address started more than 5 calls in 10 minutes. Wait, or change the limit in [`api/visitor/call.js`](api/visitor/call.js) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the in-memory queue and of the endpoints: allowed and refused origins, the visitor key, the agents' passcode and cookie, one agent per visitor, the tokens' rooms, identities and sources, and hanging up. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
