# Online meet-and-greet: timed 1:1 turns (Laravel)

The [fan-meeting](../fan-meeting/) example written as a Laravel application. A talent sits in one room for the whole event. Fans with a ticket wait in a queue, and when a fan's turn comes, the server gives them a token for the talent's room. The countdown starts when the fan is really in the room, both pages show it, and when time is up the server removes the fan and calls the next one. The talent never has to touch a button. purpleUMe checks each fan's video, and blurs or hides what it flags.

**On the Pro plan, the free allowance and the beta credit cover about 134 hours of turns a month during the beta** (the talent and one fan, the fan's video moderated), and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated camera: that many hours of turns. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app/Services/Meeting.php`](app/Services/Meeting.php) | The event in Laravel's cache: tickets, the queue, the tokens, and `tick`, which starts each countdown, ends each turn and calls the next fan, under one cache lock |
| [`app/Http/Controllers/FanController.php`](app/Http/Controllers/FanController.php) | `POST /api/redeem` (a ticket code and a name join the queue), `GET /api/turn` (the fan's place or turn; moves the event on), `POST /api/token` (only during the fan's turn) |
| [`app/Http/Controllers/HostController.php`](app/Http/Controllers/HostController.php) | The talent's and the staff's routes: sign in, the talent's token, state, tickets, pause, resume, **End this turn now** |
| [`app/Services/HostSession.php`](app/Services/HostSession.php), [`app/Http/Middleware/RequireHost.php`](app/Http/Middleware/RequireHost.php) | The talent's and the staff's sign-in with `HOST_PASSCODE` and a signed cookie, and the `host` middleware |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The endpoints with their middleware and rate limits, and the two pages |
| [`resources/views/`](resources/views/), [`resources/js/`](resources/js/) | The fan's page (ticket, queue, the call with the countdown, thank you) and the talent's page (the room, the fan with the countdown, the staff controls), with `@purpleume/rtc` bundled by Vite |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/) and Node.js 20.19 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file. Put the secret in it as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fan-meeting-laravel
   cp .env.example .env
   ```

3. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker. On one computer the `file` cache store is enough, so you need no Redis:

   ```sh
   composer install
   npm install
   npm run build
   CACHE_STORE=file php artisan serve
   ```

4. Open http://localhost:8000/talent, sign in with the passcode and press **Start the event**. Issue two tickets of 20 seconds each.
5. Open the first ticket link in a private window and the second in another browser, and type a name in each. The first fan is called at once, joins, and both pages count down; when it reaches zero, the first fan sees a thank-you page and the second is called. Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no `APP_KEY`: it has no sessions, and the tickets and the queue live in the cache.

## How it works

1. **Tickets.** The staff issue tickets with a turn length; each has a public id and a secret code (`Str::uuid()`). The link is `/?code=<code>`. The code is not a token: the server looks it up. `POST /api/redeem` puts the ticket in the queue and keeps the code in a cookie.
2. **One room for the event.** The talent joins the event's room (`MEET_ROOM`, `fan-meeting` by default) once and stays. Their camera and microphone are published once for the whole event.
3. **The clock is the server's, moved by the polls.** The fan's page asks `GET /api/turn` and the talent's page asks `GET /api/host/state` every two seconds, and each request runs `Meeting::tick()`. Nothing has to wake the server up, so no queue worker or scheduler is needed. `tick` runs inside `Cache::lock()`, which Redis shares between every PHP worker and server, so two polls never call two fans at once.
4. **Your turn.** `tick` calls the first fan in the queue. Only then does `POST /api/token` answer for that ticket: a token signed with `AccessToken::mint`, with the identity `fan-<ticket id>`, the ticket's name, a ttl of 60 seconds to join, the camera and the microphone, and `moderation: true`.
5. **The countdown starts in the room.** While a fan is called, `tick` asks `$client->participants->list()` (at most every two seconds) whether that identity is in the room. When it is, the turn gets its end time, and the server sends it on the topic `turn` with `$client->rooms->sendMessage()`, so both pages start the same countdown at once. A fan who does not join within 45 seconds keeps the ticket and the next fan is called.
6. **Time up.** When the end time passes, `tick` marks the ticket used and calls `$client->participants->remove($room, $identity, ban: true)`: the fan leaves the room, and their token cannot bring them back. The fan's page sees the disconnect and shows the thank-you page. The staff can also **End this turn now** or pause the queue.
7. **Limits.** Named rate limiters (`throttle:redeem` and `throttle:sign-in`, in [`AppServiceProvider`](app/Providers/AppServiceProvider.php)) count requests per IP address, so nobody can try ticket codes or passcodes quickly.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `fan-meeting-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `fan-meeting-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables. Give it a public domain.

## Before you go live

- **Your checkout.** Replace **Issue tickets** with your own checkout, and store each ticket with the buyer's account, so a removed fan's identity comes from the ticket and not from anything they type.
- **Your sign-in.** One passcode for the talent and every staff member is a placeholder. Use your own sign-in (one of Laravel's starter kits, for example) and keep the `host` middleware on those routes.
- **Redis.** Keep `CACHE_STORE=redis` once you run more than one server. The `file` store's lock is not shared between servers, and the `array` store forgets everything after each request.
- **Lost connections.** The SDK reconnects by itself; this sample keeps the original end time. Decide whether your rule gives back the lost seconds.
- **Moderation.** Fan videos are moderated whatever the project's default is. Set the action of each category (`blur` or `block`) in the project's [moderation settings](https://purpleume.com/docs/moderation/); `block` stops a flagged video before it reaches the talent.
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Set `HOST_PASSCODE` in `.env` or the service's environment variables |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, set `REDIS_URL`, or on one computer set `CACHE_STORE=file` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| `This ticket is not valid.` | The ticket was issued with another cache (another `CACHE_STORE`, or the cache was cleared); issue new ones |
| Nobody is called | The queue is paused, or no page is open: the polls move the event on |
| The countdown does not start | The fan has not joined the room yet (camera refused, or still connecting); after 45 seconds the next fan is called |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests of the routes and of `tick` with the cache in memory and a stand-in for purpleUMe's REST API: redeeming a ticket, no token before the turn and the fan's token at it (room, identity, ttl, grants, moderation), the countdown starting only when the fan is in the room with one `turn` message, removal with a ban when time is up and the next fan called, the no-show who keeps the ticket, pause and **End this turn now**, the staff routes and their passcode, and `GET /healthz`. They need neither Redis nor a purpleUMe account.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/).
