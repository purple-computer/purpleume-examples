# Webinar with Q&A (Laravel)

The webinar example written as a Laravel application. A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. Controllers mint the tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) and send approved questions into the room from the server, and the page uses [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) bundled by Vite.

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | Joining, the presenters' sign-in, the token, the stage, the votes, the webhook and the pages |
| [`app/Services/People.php`](app/Services/People.php), [`app/Services/PresenterSession.php`](app/Services/PresenterSession.php) | Who is who: a presenter signed in with `PRESENTER_PASSCODE`, or an attendee who joined with a name (a cookie and the cache) |
| [`app/Services/WebinarTokens.php`](app/Services/WebinarTokens.php) | A token for the webinar room by role: presenters publish camera, microphone and screen; attendees `publish: false` with the `message` grant |
| [`app/Http/Controllers/StageController.php`](app/Http/Controllers/StageController.php) | The token, approving (`POST /api/stage`, sent with `$client->rooms->sendMessage` on the topic `stage`) and one upvote per identity (`POST /api/vote`, topic `votes`) |
| [`app/Services/Stage.php`](app/Services/Stage.php) | The questions on stage and the voters in Laravel's cache, changed under one cache lock |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php), [`app/Services/Attendance.php`](app/Services/Attendance.php) | `participant.joined` and `participant.left`, and each attendee's visits added up (optional) |
| [`resources/views/webinar.blade.php`](resources/views/webinar.blade.php), [`resources/js/webinar.js`](resources/js/webinar.js) | The page: `Room.connect(token, { getToken, messages: true })`, Share slides (`publishScreen`), the question box and the presenters' queue |
| [`resources/views/join.blade.php`](resources/views/join.blade.php), [`resources/views/presenter.blade.php`](resources/views/presenter.blade.php), [`resources/js/join.js`](resources/js/join.js) | The join form and the presenters' sign-in |
| [`tests/`](tests) | Tests of the token, approving, voting and the webhook |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar-laravel
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `PRESENTER_PASSCODE`.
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

5. Open http://localhost:8000, click **Sign in as a presenter**, and sign in with your name and the passcode: your camera goes live. Press **Share slides** and pick a tab or window.
6. In a private window (or another browser), join with a name. You see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no `APP_KEY`: it has no sessions, and the stage and the attendance live in Redis.

## How it works

1. **Roles in the token.** `POST /api/token` reads who the visitor is from their cookie, never from the request body, and mints a token for the room `WEBINAR_ROOM`. A presenter gets `sources: ['camera', 'microphone', 'screen']`; an attendee gets `publish: false`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-<id>`, `attendee-<random id>`), so every page can tell who presents.
2. **Joining.** The join form posts the name as JSON to `/api/attendee`, which keeps the attendee in the cache under a random session and sets it in an `HttpOnly`, `SameSite=Lax` cookie. The route accepts JSON only, so another site's HTML form cannot make a browser join under a name it chose.
3. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page trusts `from.identity`, which purpleUMe fills in, and shows the asker's name from the token. Just after messages open, a send can fail with `not_connected`; the page tries once more.
4. **Approve.** A presenter's **Approve** posts the question to `/api/stage`, which checks that the person presents, saves it under `Cache::lock` and then sends it to the room with `$client->rooms->sendMessage($room, ['topic' => 'stage', 'payload' => ...])`. Every page, the presenters' included, adds it to the list; other presenters drop it from their queue. A second approval of the same question sends nothing. **Dismiss** only removes it from that presenter's queue.
5. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics.
6. **Upvotes.** `/api/vote` adds the voter's identity to the question's voters under the same lock, so each person counts once, and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage`.
7. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified on `$request->getContent()`, applied once per event id and kept. Presenters open **Attendance** to see who came and for how long.
8. **Simulcast.** Presenters' cameras are sent in several layers, and each attendee receives the one their connection can take, without any code here.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `webinar-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET`, `PRESENTER_PASSCODE` and `PURPLEUME_WEBHOOK_SECRET` (leave the last one empty until you set up the webhook).
- **Railway.** Create a service from this repository with the root directory `webinar-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `PRESENTER_PASSCODE` in the service's variables. Give it a public domain.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the application, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The route is in `routes/api.php`, which has no CSRF check, and the controller verifies the signature over `$request->getContent()`, the body exactly as it arrived.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in `SessionController::join` (or require a sign-in for attendees too) before the cookie is set; the token route only trusts the cookie.
- **Presenters' sign-in.** `PRESENTER_PASSCODE` is one passcode for every presenter, in place of a real sign-in. Put the presenters behind your own login (for example one of Laravel's starter kits) and take their identity from your user id.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Save questions in your database if you need a record, or if presenters may reload.
- **Redis.** Keep `CACHE_STORE=redis`. The lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request. The stage is kept for seven days and the attendance for thirty; copy them to your database if you need them longer.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` in the log, `Could not join` on the page | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set PRESENTER_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `wrong passcode` | Type the passcode from `PRESENTER_PASSCODE` |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `too many requests, slow down` | One IP address sent more than 120 requests in a minute. Wait, or change the limit in [`AppServiceProvider`](app/Providers/AppServiceProvider.php) |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests with a made-up secret, the cache in memory and a stand-in for purpleUMe's REST API: the grants by role, the cookie deciding the role whatever the body says, joining with a name and JSON only, the presenters' passcode, approving (presenters only, checked keys, sent once, a room that is not open), one vote per identity, and the webhook and the attendance page (signature, a changed body, repeats, other rooms, visits added up). They need neither Redis nor a purpleUMe account.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
