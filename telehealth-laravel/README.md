# Video visits with a waiting room (Laravel)

The telehealth example written as a Laravel application. A clinician creates a visit and sends the patient a link. The patient opens it, checks their camera, microphone and network, and goes to the waiting room. The clinician sees them arrive in the lobby and presses **Admit**; only then does the server give the patient a connection token. The two talk on camera with a chat beside the video, and **End visit** closes the room. Controllers mint the tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk), and the pages use [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) bundled by Vite.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of visits a month during the beta** (a patient and a clinician, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The clinic's routes (behind the `clinician` middleware), the patient's link and routes, the webhook, and the pages |
| [`app/Services/Visits.php`](app/Services/Visits.php) | The visits, their links and the patients' sessions in Laravel's cache, changed under one cache lock |
| [`app/Http/Controllers/ClinicController.php`](app/Http/Controllers/ClinicController.php) | Sign-in, creating a visit, the lobby, Admit, the clinician's token and End visit |
| [`app/Http/Controllers/PatientController.php`](app/Http/Controllers/PatientController.php) | The link, the waiting room, and the patient's token once they are admitted |
| [`app/Services/VisitTokens.php`](app/Services/VisitTokens.php) | Tokens for the visit's room with the PHP SDK |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php) | `room.started` and `room.finished`: when each call began and ended (optional) |
| [`app/Services/ClinicianSession.php`](app/Services/ClinicianSession.php) | The mock sign-in: one passcode and a signed cookie |
| [`resources/views/`](resources/views), [`resources/js/`](resources/js) | The clinic (`/clinic`), the patient's page (`/visit`), and the call for both sides (`call.js`) |
| [`tests/`](tests) | Tests of the sign-in, the visit from link to end, the tokens and the webhook |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-laravel
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `CLINICIAN_PASSCODE`.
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

5. Open http://localhost:8000/clinic, type the passcode and sign in. Type a patient's name and press **Create a visit**; the page shows the patient's link.
6. Open the link in a private window. Allow the camera and microphone, then press **Go to the waiting room**.
7. In the clinic, the patient now shows as waiting. Press **Admit**.

Use headphones or mute the speakers, or the two windows will feed back.

The application needs no database and no `APP_KEY`: it has no sessions, and the visits live in Redis.

## How it works

1. **The visit and the link.** **Create a visit** posts the patient's name to `/api/clinic/visits`. `Visits` makes a visit with its own room, `visit-<uuid>`, and a random key for the link `/v/<key>`; it keeps only the SHA-256 of the key. purpleUMe has nothing to create in advance: the room starts when the first of the two joins.
2. **Opening the link.** `GET /v/<key>` starts a patient session in an `HttpOnly` cookie and redirects to `/visit`, so the key leaves the address bar. Opening the link again starts a new session and ends the earlier one, so a forwarded link does not let two people in.
3. **The device check.** The patient's page shows the camera, and measures the round trip to purpleUMe with `measureRtt('global')`, which needs no token.
4. **The waiting room.** **Go to the waiting room** makes the page post to `/api/visit/wait` every two seconds. Each post says the patient is still there; a page that stops asking for 15 seconds (the tab was closed) is out of the waiting room. The clinic's lobby asks `/api/clinic/visits` every two seconds and shows who is waiting.
5. **Admit, then the token.** **Admit** posts to `/api/clinic/visits/{id}/admit`, which changes `waiting` to `admitted` under `Cache::lock`, so only a patient who is waiting at that moment is admitted, once. The answer carries the clinician's token. The patient's next `wait` answers `admitted`, and only then does `/api/visit/token` give the patient a token; before that it answers 403.
6. **Tokens.** `VisitTokens` calls `$tokens->mint(room:, identity:, name:, ttl: 600, grants: new Grants(...))` for that visit's room only, with the identities `patient` and `clinician`, the sources `camera` and `microphone`, and the `message` grant for the chat. The browser never names the room or the identity. Each side passes its token route as `getToken` to `Room.connect`, so a reconnect is checked again.
7. **The visit.** Both publish the camera and the microphone, and show the other side's video from `trackSubscribed`. While the SDK reconnects, the page says so. The chat goes through `room.sendMessage` on the topic `chat`; right after joining, the message channel can still be opening, so a send that fails with `not_connected` is tried again.
8. **Ending.** **End visit** posts to `/api/clinic/visits/{id}/end`. The server marks the visit finished and closes the room with `$client->rooms->close($room)`, which disconnects both sides. The link and the token routes stop working.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `telehealth-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET`, `CLINICIAN_PASSCODE` and `PURPLEUME_WEBHOOK_SECRET` (leave the last one empty until you set up the webhook).
- **Railway.** Create a service from this repository with the root directory `telehealth-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `CLINICIAN_PASSCODE` in the service's variables. Give it a public domain.

## Webhooks (optional)

The visits work without them. With them, the lobby shows when each call began and ended, as purpleUMe saw it.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `room.started` and `room.finished`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The route is in `routes/api.php`, which has no CSRF check, and the controller verifies the signature over `$request->getContent()`, the body exactly as it arrived. Each event id is applied once (`Cache::add`), so a delivery that arrives twice changes nothing.

## Before you go live

- **Clinicians' sign-in.** `CLINICIAN_PASSCODE` is one passcode for the whole clinic, in place of a real sign-in. Put the clinic behind your own login (for example one of Laravel's starter kits, in place of the `clinician` middleware), give each visit its clinician, and check in `admit`, `token` and `end` that the visit is theirs.
- **The link.** Anyone with the link can wait in the waiting room until the visit ends, and the clinician decides who is admitted by the name and the video. If the patient has an account with you, have them sign in instead and take the visit from their account.
- **Records.** Visits are forgotten seven days after they were created. Keep the visit, the times from the webhook and any notes in your own database, under the rules that apply to health records where you work.
- **Redis.** Keep `CACHE_STORE=redis`. The lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request.
- **Moderation.** Between a clinician and their patient, project-wide moderation may not be what you want. Check the project's moderation setting before you go live.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| `The patient is not in the waiting room.` | The patient closed the page or left the waiting room. They come back by pressing **Go to the waiting room** again |
| `This link does not work any more` | The visit has ended, or the link is wrong. Create a new visit |
| `too many requests, slow down` | One IP address sent more than 120 requests in a minute. Wait, or change the limit in [`AppServiceProvider`](app/Providers/AppServiceProvider.php) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests with a made-up secret, the cache in memory and a stand-in for purpleUMe's REST API: the clinician's passcode and cookie, the patient's link and cookie, a link opened twice, admitting only a patient who is waiting, no token before admitting, the tokens' rooms, identities and grants, ending a visit and closing its room, and the webhook's signature, repeats and times. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
