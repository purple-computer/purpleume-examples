# Video support widget (Laravel)

The support-widget example written as a Laravel application. A site owner pastes one `<script>` tag into their pages, and a **Talk to us on video** button appears in the bottom right corner. A visitor who presses it waits in a queue; an agent sees them in a separate console, answers, and the two talk on camera. Each visitor gets a room of their own. Controllers mint the tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk), and the widget and the console use [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) built by Vite.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these calls a month during the beta** (a visitor and an agent, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The widget's routes under `/api/visitor`, the console's routes under `/api/agent`, the demo page, the console and the widget's files |
| [`app/Services/Tickets.php`](app/Services/Tickets.php) | The queue in Laravel's cache, changed under one cache lock |
| [`app/Http/Controllers/VisitorController.php`](app/Http/Controllers/VisitorController.php) | Joining the queue, waiting, and the visitor's token once an agent answers |
| [`app/Http/Controllers/AgentController.php`](app/Http/Controllers/AgentController.php) | Sign-in, the queue, Answer, the agent's token and hanging up |
| [`app/Services/CallTokens.php`](app/Services/CallTokens.php) | Tokens for the call's room with the PHP SDK |
| [`app/Http/Middleware/WidgetOrigin.php`](app/Http/Middleware/WidgetOrigin.php), [`config/cors.php`](config/cors.php) | Which sites may use the widget, and their CORS headers |
| [`app/Http/Controllers/WidgetController.php`](app/Http/Controllers/WidgetController.php) | Serves `widget.js` and points `/widget/rtc.js` at the SDK built by Vite, both for any site |
| [`app/Services/AgentSession.php`](app/Services/AgentSession.php) | The mock sign-in: one passcode and a signed cookie |
| [`resources/widget/widget.js`](resources/widget/widget.js) | The widget: the button and the call panel in a shadow root, the queue, and the call |
| [`resources/views/agent.blade.php`](resources/views/agent.blade.php), [`resources/js/agent.js`](resources/js/agent.js) | The agent console at `/agent`: sign in, the queue, Answer, the call and screen sharing |
| [`resources/views/demo.blade.php`](resources/views/demo.blade.php) | A demo page that stands for your customer's site |
| [`tests/`](tests) | Tests of the allowed sites, the queue, the agents' sign-in, the tokens and hanging up |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/support-widget-laravel
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `AGENT_PASSCODE`.
4. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer:

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

5. Open http://localhost:8000/agent, type your name and the passcode, and sign in.
6. In a private window, open http://localhost:8000. That page stands for your customer's site. Press **Talk to us on video**, then **Start video call**. The visitor appears in the console; press **Answer**.

Use headphones or mute the speakers, or the two windows will feed back.

The application needs no database and no `APP_KEY`: it has no sessions, and the queue lives in Redis.

To try the widget on another site, add the site's origin to `ALLOWED_ORIGINS`, for example `ALLOWED_ORIGINS=http://127.0.0.1:5500`, restart, and put the line from the demo page in that site's HTML. Use `docker compose` for this: the widget loads the SDK from `/build/`, and the [`Caddyfile`](Caddyfile) in the container sends those files with `Access-Control-Allow-Origin: *`; `php artisan serve` does not.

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

1. **The button.** `widget.js` draws the button and the panel inside a shadow root, so the site's CSS and the widget's CSS do not touch each other. Nothing else is loaded until the visitor starts a call; then it imports `/widget/rtc.js`, which redirects to the SDK's file in Vite's build (`resources/js/rtc.js` re-exports `@purpleume/rtc`). Both answers carry `Access-Control-Allow-Origin: *`, so other sites can load them.
2. **The queue.** **Start video call** posts the visitor's name and the page they are on to `/api/visitor/call`. The server answers with a ticket and a random key that only this widget holds, and the widget asks `/api/visitor/wait` every 2 seconds with both. A visitor who stops asking for 30 seconds (closed the tab) leaves the queue.
3. **Allowed sites.** Every widget request carries the page's `Origin`, which the page cannot change. The `widget` middleware refuses with 403 any origin that is not in `ALLOWED_ORIGINS` and not this server itself; Laravel's `HandleCors`, configured in [`config/cors.php`](config/cors.php), answers the preflight and adds the CORS headers for the same sites.
4. **Answering.** The console lists the queue every 2 seconds. **Answer** posts to `/api/agent/accept`, which gives the ticket to that agent under `Cache::lock`, so two agents cannot answer the same visitor. The room is `support-<ticket>`, a new one for each visitor; it starts when the first of the two joins.
5. **Tokens.** The agent gets a token with the answer; the widget gets its own on its next `wait`. Both come from `$tokens->mint(room:, identity:, name:, ttl: 600, grants: new Grants(...))`, for that room only, with identities the server chose (`agent-...`, `visitor-<ticket>`). The agent's grants allow `camera`, `microphone` and `screen`; the visitor's only `camera` and `microphone`. Each side passes `getToken` to `Room.connect`, so a reconnect gets a new token from the same ticket.
6. **The call.** Both publish the camera and the microphone. Remote video arrives in `trackSubscribed`. The agent can share their screen with `publishScreen`; the widget shows the newest video, so the screen covers the agent's camera while it is shared.
7. **Hanging up.** Either side posts to its `end`. When the call had been answered, the server closes the room with `$client->rooms->close($room)`, which disconnects whoever is still in it, and the ticket is marked ended.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the widget's SDK and the console with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `support-widget-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET`, `AGENT_PASSCODE` and `ALLOWED_ORIGINS`.
- **Railway.** Create a service from this repository with the root directory `support-widget-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `AGENT_PASSCODE` and `ALLOWED_ORIGINS` in the service's variables. Give it a public domain.

## Before you go live

- **Agents' sign-in.** `AGENT_PASSCODE` is one passcode for every agent, in place of a real sign-in. Put the console behind your own login (for example one of Laravel's starter kits, in place of the `agent` middleware) and take the agent's identity from your user id.
- **Who may call.** Any visitor of an allowed site can join the queue, 5 times per IP address in 10 minutes. A script outside a browser can send any `Origin`, so the origin check decides which sites can embed the widget; it does not stop a determined caller. If your customers are signed in to their site, have that site's server vouch for them (for example a signed value in a `data-` attribute that your server checks).
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of callers cannot run up your bill.
- **Moderation.** Visitors are strangers to your agents. Turn moderation on in the project, or pass `moderation: true` to `mint` in [`CallTokens`](app/Services/CallTokens.php) for the visitor, if agents should not see what the camera shows unchecked.
- **Redis.** Keep `CACHE_STORE=redis`. The lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request.
- **Records.** The queue forgets a call 10 minutes after it ends. Store the visitor, the agent, the page and the time in your own database if you need a history.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the JavaScript that the widget and the console load.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set AGENT_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `Cannot reach the support server from this site` | Add the site's origin (`https://www.example.com`, no path) to `ALLOWED_ORIGINS` and restart |
| No button on the site | Check the `src` of the script tag, and the site's Content Security Policy (`script-src`) |
| The widget stays at `Connecting to...` on another site | The SDK under `/build/` was refused for CORS. Serve the application through the [`Caddyfile`](Caddyfile) (the container does), or send `Access-Control-Allow-Origin: *` for `/build/` from your own web server |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build` |
| `every agent is busy, try again in a few minutes` | 50 people are waiting already. Answer some, or raise `MAX_WAITING` in [`Tickets`](app/Services/Tickets.php) |
| `too many requests, slow down` | One IP address started more than 5 calls in 10 minutes. Wait, or change the limit in [`AppServiceProvider`](app/Providers/AppServiceProvider.php) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests with a made-up secret, the cache in memory and a stand-in for purpleUMe's REST API: allowed and refused origins with their CORS headers, the visitor key, the agents' passcode and cookie, requests from another site with the agent's cookie, one agent per visitor, the tokens' rooms, identities and sources, hanging up and closing the room, the limit on calls per address, and the widget's files. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
