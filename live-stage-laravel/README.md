# Live broadcast with audience participation, with Laravel

The [live-stage](../live-stage) example written as a Laravel application. A host goes live from the browser or from OBS, and viewers watch. A viewer can raise a hand; the host brings them on stage, where they are on camera for everyone, and sends them back to the audience afterwards. Controllers sign the tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) and keep the raised hands and the stage in Laravel's cache (Redis); two Blade pages join with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), bundled by Vite. purpleUMe checks the video of the host and of everyone on stage, and blurs or hides what it flags.

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a broadcast to 24 viewers during the beta** (25 people, the host's video moderated), or about 33 hours with one guest on stage; after the beta, the free allowance alone covers about 20 hours, or 16 with a guest. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: that many hours of broadcast, half with a guest on stage. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The endpoints the pages call, with their middleware (the viewer's cookie, the host's cookie, the rate limits), and the two pages |
| [`app/Services/Stage.php`](app/Services/Stage.php) | The tokens (view-only for viewers, publishing for the host, the guests on stage and OBS) and sending a guest back with `participants->remove(..., ban: true)` |
| [`app/Services/StageStore.php`](app/Services/StageStore.php) | Raised hands and the stage in Laravel's cache, changed under one `Cache::lock` |
| [`app/Http/Controllers/ViewerController.php`](app/Http/Controllers/ViewerController.php) | `/api/join`, `/api/token`, `/api/hand`, `/api/me`, `/api/leave-stage` |
| [`app/Http/Controllers/HostController.php`](app/Http/Controllers/HostController.php) | The host's routes under `/api/host/`: sign-in, tokens, the OBS settings, hands and stage, bring on stage, send back |
| [`app/Services/HostSession.php`](app/Services/HostSession.php), [`app/Services/Viewers.php`](app/Services/Viewers.php), [`app/Http/Middleware/`](app/Http/Middleware/) | The host's signed cookie, the viewer's random cookie and their id |
| [`app/Providers/AppServiceProvider.php`](app/Providers/AppServiceProvider.php) | The SDK's `AccessToken` and `PurpleumeClient` from the API key secret, and the named rate limiters |
| [`resources/views/watch.blade.php`](resources/views/watch.blade.php), [`resources/js/watch.js`](resources/js/watch.js) | The viewer's page: watching, raising a hand, and joining again on stage and back |
| [`resources/views/host.blade.php`](resources/views/host.blade.php), [`resources/js/host.js`](resources/js/host.js) | The host's page at `/host`: sign-in, going live, the OBS settings, raised hands and the stage |
| [`resources/js/stage-view.js`](resources/js/stage-view.js) | The video tiles, with what moderation is doing to each |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage-laravel
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose a passcode of at least 12 characters for `HOST_PASSCODE`. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer (or `CACHE_STORE=file` in `.env` on one computer):

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

4. Open http://localhost:8000/host, sign in with the passcode and click **Go live with camera**.
5. Open http://localhost:8000 in a private window, type a name and click **Watch**. Click **Raise hand**. On the host's page, click **Bring on stage**: the viewer's camera comes on and everyone sees them. **Send back** returns them to the audience.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same viewer; open more viewers in other browsers or private windows.

The application needs no database and no `APP_KEY`: it has no sessions, and the stage lives in Redis.

## How it works

1. **One room.** Everyone joins the room `live-stage` (`ROOM_NAME` changes it). The server decides the room, the identity and what each token allows; the browser never sends any of them.
2. **The host** signs in with the passcode at `/host`. `HostSession` checks it and sets a signed, HTTP-only, `SameSite=Strict` cookie for 12 hours, signed with a key derived from the API key secret and the passcode. The `host` middleware refuses every other route under `/api/host` without it. Only with that cookie does the server give out the host's token, which may publish a camera and a microphone.
3. **Viewers** get a random value in a cookie (the `viewer` middleware). Their id, which is also their identity in the room, is an HMAC of that value: everyone in the room can see identities, and the cookie value itself would let someone raise a hand or leave the stage as that viewer. Their token has `new Grants(publish: false, subscribe: true, sources: [])`. They can watch, and nothing they send is accepted.
4. **Raise hand.** The page tells `/api/hand`, and from then on asks `/api/me` every 2 seconds. A hand whose page stops asking for 20 seconds disappears from the host's list. The host's page reads the list every 2 seconds.
5. **Bring on stage.** A participant's grants cannot be changed while they are connected: a token's grants are fixed when they join. So the server marks the viewer as on stage, and their page, on its next question, leaves the room, asks `/api/token` for a new token that can publish, and joins again with it. Each turn on stage has its own identity (`<viewer id>.stage-<random>`). The stage takes three guests at a time. `StageStore` changes the stage only while it holds `Cache::lock('live-stage:lock')`, which Redis shares between every PHP worker and server, so two changes at the same moment never both win.
6. **Send back.** The server marks the guest as back in the audience, then removes their stage identity from the room with `$client->participants->remove($room, $identity, ban: true)`. The page sees that it was removed, asks for a token again, gets a view-only one and joins again to watch. The ban keeps the stage identity out of the room until its token expires, so a stage token the page still holds cannot put the guest back on stage. A guest can also click **Leave the stage**.
7. **Moderation.** The tokens of the host, of the OBS broadcast and of the guests on stage turn moderation on for that participant's video (`moderation: true`), whatever the project's default is. Viewers publish nothing, so there is nothing to check. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, the person's own preview included, and the tile says so. A guest removed by a moderation `disconnect` action goes back to the audience. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** Named rate limiters (in [`AppServiceProvider`](app/Providers/AppServiceProvider.php)) count each viewer route per viewer and per IP address, and allow 10 sign-in attempts per IP address in 10 minutes.
9. **The pages.** The Blade views load their scripts with `@vite`; Vite bundles `@purpleume/rtc` into them. The tiles call `track.attach(element)` on a `<video>`, which is what lets the SDK blur or black out flagged video.

Raised hands travel through the server, not through the room: the server decides who is on stage, so it has to know. With hundreds of hands up at once, you could tell each viewer with [messages](https://purpleume.com/docs/messages/) (`rooms->sendMessage` with `to`) instead of having their pages ask.

## Broadcast from OBS

The host can go live from OBS Studio over WHIP instead of the camera in the browser. On the host's page, click **Broadcast from OBS**: the server makes a token for the identity `studio` that may publish, valid for 4 hours, and the page shows it with the address. In OBS, open **Settings > Stream**, choose the service **WHIP**, and enter the address as **Server** and the token as **Bearer Token**. Stop the camera on the host's page first, or both will be on stage.

The token is the stream key: OBS uses the same one every time it connects, so it lasts the whole broadcast instead of 10 minutes. Treat it like a password. For the encoder settings, see the [obs-broadcast](../obs-broadcast/) example and [WHIP](https://purpleume.com/docs/whip/).

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages' scripts with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `live-stage-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `live-stage-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables. Give it a public domain.

## Before you go live

This example shows the mechanics. Running a public broadcast where viewers come on camera is your responsibility:

- **Redis.** Keep `CACHE_STORE=redis` when you run more than one server. The lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request. Raised hands and the stage stay in Redis across restarts.
- **Sign-in.** One shared passcode is a stand-in. Use your own sign-in for the host (one of Laravel's starter kits, for example), and decide in [`RequireHost`](app/Http/Middleware/RequireHost.php) who may host.
- **Viewers.** Anyone with the address can watch, on your bill. If your broadcast is not for everyone, check who may watch in `/api/join` and `/api/token`.
- **Terms and consent.** A guest on stage is seen by every viewer. Write terms for your viewers, and tell guests before their camera comes on.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the host's and the guests' video keeps flowing to every viewer unchecked; with `closed`, the server holds it back until moderation resumes, and the stage goes dark. The page shows a notice meanwhile. Choose the fail mode before you invite guests on stage, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example blurs or hides flagged video and leaves the rest to the host. Add a [webhook](https://purpleume.com/docs/webhooks/) for `moderation.flagged` if your service should send a guest back or remove the host by itself; verify its signature over `$request->getContent()`, as in [random-chat-laravel](../random-chat-laravel).
- **Room size.** Every viewer is a participant. The number of people in a room [depends on your plan](https://purpleume.com/docs/concepts/).
- **Spending limit.** Set a spending limit in the dashboard, so that a crowd of viewers cannot run up your bill.
- **Proxies.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` and `X-Forwarded-Proto` from any address, because on Render and Railway the application is reachable only through their proxy; then the per-IP limits work and the cookies are marked `Secure`. Behind your own proxy, list its address in `trustProxies` instead.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **The secrets.** They stay in the server's environment. Do not give them a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` or `Set HOST_PASSCODE in .env` | Put both in `.env` (or the service's variables) and restart |
| `HOST_PASSCODE must be at least 12 characters` | Choose a longer passcode |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, set `REDIS_URL`, or use `CACHE_STORE=file` on one computer |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| "Waiting for the host to go live" | The host has not clicked **Go live with camera**, or OBS is not streaming |
| The raised hand does not appear on the host's page | The viewer's page must stay open. Two tabs of the same window are the same viewer |
| `that hand is no longer up` | The viewer lowered the hand or closed the page |
| `the stage is full` | Send a guest back first; the stage takes three |
| `too many attempts, wait 10 minutes` | Ten wrong passcodes from one address; wait, or `php artisan cache:clear` on your computer |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests of the stage (raising and lowering hands, hands that time out, bringing on stage, the size of the stage, sending back) and of the routes: the viewer's view-only token and its HMAC identity, the stage token with its own identity and moderation, send back with `participants->remove` and `ban: true` (with a stand-in for purpleUMe's REST API), the host cookie (no cookie, a forged one, an expired one and a changed passcode are refused), the host and OBS tokens, the request limits, and the 500 that names a missing setting. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
