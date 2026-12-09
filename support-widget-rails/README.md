# Video support widget (Ruby on Rails)

The support-widget example written as a Ruby on Rails application. A site owner pastes one `<script>` tag into their pages, and a **Talk to us on video** button appears in the bottom right corner. A visitor who presses it waits in a queue; an agent sees them in a separate console, answers, and the two talk on camera. Each visitor gets a room of their own. There is no Ruby SDK: Rails signs the tokens itself with Ruby's `openssl` and closes rooms with `Net::HTTP`, and the widget and the console use [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), pinned with importmap-rails.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these calls a month during the beta** (a visitor and an agent, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The widget's routes under `/api/visitor`, the console's routes under `/api/agent`, the demo page, the console and the widget's files |
| [`app/models/tickets.rb`](app/models/tickets.rb) | The queue in `Rails.cache`, changed under one lock (`SET NX` on Redis) |
| [`app/controllers/visitor_controller.rb`](app/controllers/visitor_controller.rb) | Which sites may use the widget and their CORS headers, joining the queue, waiting, and the visitor's token once an agent answers |
| [`app/controllers/agent_controller.rb`](app/controllers/agent_controller.rb) | Sign-in, the queue, Answer, the agent's token and hanging up |
| [`app/models/call_tokens.rb`](app/models/call_tokens.rb) | Tokens for the call's room, with the grants of each side |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb), [`lib/purpleume_api.rb`](lib/purpleume_api.rb) | Local signing without an SDK, and `DELETE /v1/rooms/{room}` with `Net::HTTP` |
| [`app/controllers/widget_controller.rb`](app/controllers/widget_controller.rb) | Serves `widget.js` and `/widget/rtc.js` (the SDK) to any site |
| [`app/widget/widget.js`](app/widget/widget.js) | The widget: the button and the call panel in a shadow root, the queue, and the call |
| [`app/views/pages/agent.html.erb`](app/views/pages/agent.html.erb), [`app/javascript/agent.js`](app/javascript/agent.js) | The agent console at `/agent`: sign in, the queue, Answer, the call and screen sharing |
| [`app/views/pages/demo.html.erb`](app/views/pages/demo.html.erb) | A demo page that stands for your customer's site |
| [`config/importmap.rb`](config/importmap.rb), [`vendor/javascript/@purpleume--rtc.js`](vendor/javascript/@purpleume--rtc.js) | The import map, and `@purpleume/rtc` 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports |
| [`test/`](test/) | Minitest: tokens against the SDK test vectors, the allowed sites and CORS, the queue, the agents' sign-in, the tokens, hanging up and the limit on calls |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container (Puma), the Render Blueprint with Redis, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with OpenSSL 3, and a purpleUMe account. No database, no Node.js.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/support-widget-rails
   bundle install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `AGENT_PASSCODE`. Load it into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

4. Open http://localhost:3000/agent, type your name and the passcode, and sign in.
5. In a private window, open http://localhost:3000. That page stands for your customer's site. Press **Talk to us on video**, then **Start video call**. The visitor appears in the console; press **Answer**.

Use headphones or mute the speakers, or the two windows will feed back.

Without `REDIS_URL`, the queue lives in the memory of the one `bin/rails server` process, which is enough on your computer.

To try the widget on another site, add the site's origin to `ALLOWED_ORIGINS`, for example `ALLOWED_ORIGINS=http://127.0.0.1:5500`, restart, and put the line from the demo page in that site's HTML.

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

1. **The button.** `widget.js` draws the button and the panel inside a shadow root, so the site's CSS and the widget's CSS do not touch each other. Nothing else is loaded until the visitor starts a call; then it imports `/widget/rtc.js`, the same SDK file the console's import map pins. `WidgetController` sends both with `Access-Control-Allow-Origin: *` and skips Rails' cross-origin JavaScript check, because other sites are meant to load them.
2. **The queue.** **Start video call** posts the visitor's name and the page they are on to `/api/visitor/call`. The server answers with a ticket and a random key that only this widget holds (it keeps only the key's SHA-256), and the widget asks `/api/visitor/wait` every 2 seconds with both. A visitor who stops asking for 30 seconds (closed the tab) leaves the queue.
3. **Allowed sites.** Every widget request carries the page's `Origin`, which the page cannot change. `VisitorController` refuses with 403 any origin that is not in `ALLOWED_ORIGINS` and not this server itself, answers the preflight of the allowed ones, and adds `Access-Control-Allow-Origin` for that origin only. The widget's routes skip Rails' CSRF check: they use no cookie, and the key stands in for it.
4. **Answering.** The console lists the queue every 2 seconds. **Answer** posts to `/api/agent/accept`, which gives the ticket to that agent under the queue's lock, so two agents cannot answer the same visitor. The room is `support-<ticket>`, a new one for each visitor; it starts when the first of the two joins.
5. **Tokens.** The agent gets a token with the answer; the widget gets its own on its next `wait`. Both come from `CallTokens.mint`, which calls `PurpleumeToken.mint_token(secret, room:, identity:, name:, ttl: 600, grants:)` for that room only, with identities the server chose (`agent-...`, `visitor-<ticket>`). The agent's grants allow `camera`, `microphone` and `screen`; the visitor's only `camera` and `microphone`. Each side passes `getToken` to `Room.connect`, so a reconnect gets a new token from the same ticket.
6. **The token without an SDK.** [`lib/purpleume_token.rb`](lib/purpleume_token.rb) follows the [concepts page](https://purpleume.com/docs/concepts/): the key id from the secret, the Ed25519 seed from two HMAC-SHA256 steps, the header and claims written as JSON by hand, the Ed25519 signature from OpenSSL. The tests check it against the purpleUMe SDKs' test vectors, byte for byte.
7. **The call.** Both publish the camera and the microphone. Remote video arrives in `trackSubscribed`. The agent can share their screen with `publishScreen`; the widget shows the newest video, so the screen covers the agent's camera while it is shared.
8. **Hanging up.** Either side posts to its `end`. When the call had been answered, the server closes the room with `DELETE /v1/rooms/{room}`, which disconnects whoever is still in it, and the ticket is marked ended.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets (the console's script and the SDK), and runs Puma as user `rails` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `support-widget-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, generates `SECRET_KEY_BASE`, and asks for `PURPLEUME_API_SECRET`, `AGENT_PASSCODE` and `ALLOWED_ORIGINS`.
- **Railway.** Create a service from this repository with the root directory `support-widget-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `AGENT_PASSCODE`, `ALLOWED_ORIGINS`, `SECRET_KEY_BASE` (from `bin/rails secret`) and `TRUST_PROXY=1` in the service's variables. Give it a public domain.

## Before you go live

- **Agents' sign-in.** `AGENT_PASSCODE` is one passcode for every agent, in place of a real sign-in. Put the console behind your own login (Rails 8's `bin/rails generate authentication`, or Devise) and take the agent's identity from your user id.
- **Who may call.** Any visitor of an allowed site can join the queue, 5 times per IP address in 10 minutes. A script outside a browser can send any `Origin`, so the origin check decides which sites can embed the widget; it does not stop a determined caller. If your customers are signed in to their site, have that site's server vouch for them (for example a signed value in a `data-` attribute that your server checks).
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of callers cannot run up your bill.
- **Moderation.** Visitors are strangers to your agents. Turn moderation on in the project, or add `moderation: true` to the visitor's `mint_token` in [`CallTokens`](app/models/call_tokens.rb), if agents should not see what the camera shows unchecked.
- **Redis.** Set `REDIS_URL` whenever more than one Puma process or server runs. The memory store's lock is not shared between processes, and it forgets the queue on every restart.
- **Records.** The queue forgets a call 10 minutes after it ends. Store the visitor, the agent, the page and the time in your own database if you need a history.
- **IP addresses.** The limit on calls counts `request.remote_ip`. Behind Render's or Railway's proxy, Rails takes it from `X-Forwarded-For` only for proxies in private address ranges; if every caller shares one address, add your proxy to `config.action_dispatch.trusted_proxies`.
- **The secret.** It stays in the server's environment. Never put it in `widget.js`, a page or the import map.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env`, load it into your shell and restart, or add it to the service's environment variables |
| `Set AGENT_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `Cannot reach the support server from this site` | Add the site's origin (`https://www.example.com`, no path) to `ALLOWED_ORIGINS` and restart |
| No button on the site | Check the `src` of the script tag, and the site's Content Security Policy (`script-src`) |
| `every agent is busy, try again in a few minutes` | 50 people are waiting already. Answer some, or raise `MAX_WAITING` in [`Tickets`](app/models/tickets.rb) |
| `too many requests, slow down` | One IP address started more than 5 calls in 10 minutes. Wait, or change the limit in [`VisitorController`](app/controllers/visitor_controller.rb) |
| `Error connecting to Redis` in the log | Check `REDIS_URL`, or leave it empty on your computer |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests with a made-up secret, the cache in memory and a stand-in for purpleUMe's REST API: the tokens against the SDK test vectors, allowed and refused origins with their CORS headers, the visitor key, the agents' passcode and session, one agent per visitor, the tokens' rooms, identities and sources, hanging up and closing the room, the limit on calls per address, and the widget's files. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/).
