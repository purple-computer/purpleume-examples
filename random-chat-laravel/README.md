# Random video chat with moderation (Laravel)

The [random-chat](../random-chat/) example written as a Laravel application. Strangers are paired one to one for a video call, with text chat, a Next button and a Report button. purpleUMe checks every video and blurs or hides what it flags; this application removes whoever is flagged or reported and keeps them out of matching for a day.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php) | The endpoints the page calls, with their middleware: the visitor's cookie and the rate limits |
| [`app/Services/Matchmaker.php`](app/Services/Matchmaker.php) | The queue in Laravel's cache: pairing under one cache lock, Next, bans |
| [`app/Http/Controllers/MatchController.php`](app/Http/Controllers/MatchController.php) | Puts the visitor in the queue, and answers with a token once they are paired |
| [`app/Http/Controllers/ReportController.php`](app/Http/Controllers/ReportController.php) | Removes the person the visitor is talking to, and bans them from matching |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php) | Removes and bans whoever moderation flags (optional) |
| [`app/Services/CallTokens.php`](app/Services/CallTokens.php), [`app/Services/Removals.php`](app/Services/Removals.php) | Tokens and removals with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) |
| [`resources/views/chat.blade.php`](resources/views/chat.blade.php), [`resources/js/app.js`](resources/js/app.js) | The page: searching, the call, Next, Report and the text chat, with `@purpleume/rtc` bundled by Vite |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file and put the secret in it as `PURPLEUME_API_SECRET`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-laravel
   cp .env.example .env
   ```

3. Start the application and Redis with Docker:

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

4. Open http://localhost:8000 in a normal window and in a private window, accept the rules in both, and press Start. The two are paired. Open a third window (another browser, or another private window profile) to see Next pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

The application needs no database and no `APP_KEY`: it has no sessions or sign-in, and the queue lives in Redis.

## How it works

1. **Matching.** The page posts to `/api/match` once a second. The first person waits; the next one is paired with them, and the server makes a new room name for the two of them. Both get a token for that room and nothing else. `Matchmaker` changes the queue only while it holds `Cache::lock('rc:lock')`, which Redis shares between every PHP worker and server, so two people arriving at the same moment never end up in a room of three.
2. **Identity.** The `visitor` middleware gives each visitor a random id in a cookie. The server decides the room and the identity; the browser never sends either. The identity is an HMAC of the cookie value, not the value itself: the other person sees the identity, and the cookie value would let them act as you.
3. **Next.** The page leaves the room, tells `/api/leave`, and searches again. When the other person leaves, the page searches again by itself. Two people who just talked are not paired again for five minutes.
4. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
5. **Report.** The server already knows who the visitor is talking to, so the browser sends nothing. `Removals` bans that person from matching for a day (by id, and by IP address when it is known), then removes them from the room with `$client->participants->remove($room, $identity, ban: true)`.
6. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes and bans the flagged person in the same way, without waiting for a report. `moderation.paused` and `moderation.resumed` go to the log.
7. **Limits.** Named rate limiters (`throttle:match`, `throttle:report`, `throttle:token`, in [`AppServiceProvider`](app/Providers/AppServiceProvider.php)) count requests per visitor and per IP address, so one client cannot drain the queue or your allowance.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the page with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `random-chat-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `PURPLEUME_WEBHOOK_SECRET` (leave the second empty until you set up webhooks).
- **Railway.** Create a service from this repository with the root directory `random-chat-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}` and `PURPLEUME_API_SECRET` in the service's variables. Give it a public domain.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The route is in `routes/api.php`, which has no CSRF check, and the controller verifies the signature over `$request->getContent()`, the body exactly as it arrived.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The checkbox on the first page is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes. The page shows a notice meanwhile. For strangers on camera, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example removes anyone who is flagged. Change [`PurpleumeWebhookController`](app/Http/Controllers/PurpleumeWebhookController.php) if your service needs a different rule, for example only for the `block` action.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **Redis.** Keep `CACHE_STORE=redis`. The queue lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request. One lock covers the whole queue; for very busy sites, shard the queue (by language or region, for example) so that each shard has its own lock.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; on your computer, `php artisan cache:clear` clears it |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this site reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests of the queue (pairing, Next, leaving, bans, the lock), the endpoints (tokens only for your own match, the rate limits), Report and the webhook, with the cache in memory and a stand-in for purpleUMe's REST API. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
