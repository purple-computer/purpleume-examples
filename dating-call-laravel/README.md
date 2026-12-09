# Video call for a dating app (Laravel)

The [dating-call](../dating-call/) example written as a Laravel application. A one-to-one video call to drop into a dating app, or any app that matches people: an incoming-call screen with Accept and Decline, the call itself with your own preview, mute and camera buttons, Hang up and Report. purpleUMe checks every video and blurs or hides what it flags, and the call screen says so. The server decides who may call whom: only the two people in a call get a token for its room.

The original builds the call screens as React components; here the page is a Blade view with a small script that uses [`@purpleume/rtc`](https://purpleume.com/docs/web-sdk/) directly, bundled by Vite. Around it is a small Laravel app with two made-up users, Alex and Sam, that shows what your server has to do.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php) | The endpoints the page calls, with their middleware: the signed-in user and the rate limits |
| [`app/Services/Calls.php`](app/Services/Calls.php), [`app/Services/Call.php`](app/Services/Call.php) | The calls in Laravel's cache: ringing, answering, ending, missed and lost calls, blocks, under one cache lock |
| [`app/Http/Controllers/CallController.php`](app/Http/Controllers/CallController.php) | Start a call, ask about it (which is also how it rings), answer it, end it (cancel, decline, hang up) |
| [`app/Services/CallTokens.php`](app/Services/CallTokens.php), [`app/Http/Controllers/TokenController.php`](app/Http/Controllers/TokenController.php) | A token for the room of a call, only for the two people in it and only once it is answered, with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) |
| [`app/Http/Controllers/ReportController.php`](app/Http/Controllers/ReportController.php) | Removes the other person from the call with `ban: true` and keeps the two from calling each other |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php) | Ends the call when moderation flags a video (optional) |
| [`app/Support/Users.php`](app/Support/Users.php), [`app/Http/Middleware/SignedIn.php`](app/Http/Middleware/SignedIn.php) | Stand-ins for your users, your matches and your sign-in |
| [`resources/views/phone.blade.php`](resources/views/phone.blade.php), [`resources/js/app.js`](resources/js/app.js) | The page: your matches, the incoming and outgoing call, and the call with Mute, Camera off, Hang up and Report |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/) and Node.js 20.19 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file and put the secret in it as `PURPLEUME_API_SECRET`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-laravel
   cp .env.example .env
   ```

3. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker. Without a Redis server, set `CACHE_STORE=file` in `.env`, which is enough for one `php artisan serve` on your computer:

   ```sh
   composer install
   npm install
   npm run build
   PHP_CLI_SERVER_WORKERS=4 php artisan serve
   ```

4. Open http://localhost:8000 in a normal window and sign in as Alex. Open it again in a private window and sign in as Sam. As Alex, press Video call next to Sam; Sam's window rings. Accept, and you are in a call.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

The application needs no database and no `APP_KEY`: the two users are made up, and the calls live in Laravel's cache.

## How it works

1. **Calling.** Alex presses Video call. `CallController@store` checks that Alex and Sam are matched, and `Calls::start` checks that neither is already in a call and that neither has blocked the other, then creates the call with a new room name. `Calls` changes calls only while it holds `Cache::lock('dc:lock')`, which Redis shares between every PHP worker and server, so two people calling each other at the same moment get one call.
2. **Ringing.** Both pages ask `GET /api/call` once a second. Sam's page learns that a call is ringing and shows Accept and Decline. Nobody answering for 30 seconds makes it a missed call. The same requests tell the server that both people are still there: a call where one of them stops asking for 20 seconds (the page was closed) ends. `Call::expiry` works this out whenever a call is read, so no scheduler is needed.
3. **Answering.** Accept tells the server, and only Sam can answer a call to Sam. Then both pages ask `POST /api/token` and join the room with `Room.connect(token, { getToken })`. `CallTokens` mints a token only for the two people in the call, only after it was answered, for that call's room, with the person's own identity. The browser never picks a room or an identity.
4. **Moderation.** The token turns moderation on for both. When purpleUMe flags a video, the SDK blurs it or shows black, for the other person and in your own preview, and the page puts "Video hidden by moderation" over it. While your account's moderation is paused, the page says that video is not being checked.
5. **Hanging up.** Hang up leaves the room and tells the server. The other page sees the person leave the room, and the server's answer says why the call ended.
6. **Report.** The browser sends only the call's id. `ReportController` takes the other person from the call it stored, blocks the two from calling each other for 30 days, and removes that person from the room with `$client->participants->remove($room, $identity, ban: true)`. The reporter's page leaves afterwards; the other page shows that it was removed.
7. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes the flagged person with `ban: true` and closes the room with `$client->rooms->close($room)`, which ends the call for both. Each event id is handled once (deliveries can repeat). `moderation.paused` and `moderation.resumed` go to the log.
8. **Limits.** Named rate limiters (`throttle:poll`, `throttle:call`, `throttle:token`, `throttle:report`, in [`AppServiceProvider`](app/Providers/AppServiceProvider.php)) count requests per user and per IP address.

## Put it in your app

- **Sign-in.** Replace the `signed-in` middleware with your own `auth` middleware, and take the user id from `$request->user()`. The identity in the token is your user id.
- **Who may call whom.** Replace `Users::areMatched` with a look-up in your matches, or a policy (`Gate::allows('call', $other)`).
- **Ringing.** Your app may already reach a user's browser or phone with Laravel Reverb or push notifications; broadcast the call's state with them instead of asking once a second, and keep `Calls` as the only place where a call's state changes.
- **The call's state.** Keep calls in a database table if you want a history, or use the cache as here. The room name must be new for every call and come from your server.
- **The token.** Mint it only for the two people in an answered call, with the grants written out, `ttl: 600` and `moderation: true`, as in [`CallTokens`](app/Services/CallTokens.php). Your API key secret stays on the server.
- **Reports.** Remove the reported person with `participants->remove($room, $identity, ban: true)`, and store the report for review.

The same server works for a mobile app: the [React Native SDK](https://purpleume.com/docs/react-native-sdk/) joins the same rooms with the same tokens.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the page with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `dating-call-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `PURPLEUME_WEBHOOK_SECRET` (leave the second empty until you set up webhooks).
- **Railway.** Create a service from this repository with the root directory `dating-call-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}` and `PURPLEUME_API_SECRET` in the service's variables. Give it a public domain.

The deployed demo keeps the made-up sign-in, so anyone with the address can be Alex or Sam.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The route is in `routes/api.php`, which has no CSRF check, and the controller verifies the signature over `$request->getContent()`, the body exactly as it arrived. It accepts event types it does not know.

## Before you go live

This example shows the mechanics. Letting people meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your users' age as the law where you operate requires. The demo has no age check at all.
- **Your sign-in.** The demo's sign-in lets anyone be anyone. Replace it before real people use the app.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log, and the block lasts 30 days in the cache; your app may unmatch the two for good.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and no call is ended by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and calls go on with sound only. The page shows a notice meanwhile. For people who do not know each other, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example ends the call on any flag. Change [`PurpleumeWebhookController`](app/Http/Controllers/PurpleumeWebhookController.php) if your service needs a different rule, for example only for the `block` action, or a warning first.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of calls cannot run up your bill.
- **Redis.** Keep `CACHE_STORE=redis`. The lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, set `REDIS_URL`, or on your computer set `CACHE_STORE=file` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| The page is slow and the other window rings late | `php artisan serve` handles one request at a time. Start it with `PHP_CLI_SERVER_WORKERS=4` |
| The other window does not ring | Both windows must be signed in as different people, and must not share the cookie: use a private window |
| `... is in another call, or you are` | One of the two has a call that is not over. It ends 20 seconds after its page was closed |
| `You cannot call ...` | One of the two reported the other. On your computer, `php artisan cache:clear` clears it |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this app reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests of the calls (ringing, answering, missed and lost calls, busy, blocks), the endpoints (sign-in, calling only your matches, tokens only for the two people of an answered call, the rate limits), Report and the webhook (signature, repeated deliveries), with the cache in memory and a stand-in for purpleUMe's REST API. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/).
