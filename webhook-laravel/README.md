# Webhooks in Laravel

A purpleUMe webhook receiver in Laravel. A middleware verifies every delivery on the raw body with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk), the controller records the event id once and queues a job in the same database transaction, and answers `204` at once. The queue worker turns room and participant events into attendance and session rows.

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php) | `POST /api/webhooks/purpleume`, outside the session and CSRF middleware |
| [`app/Http/Middleware/VerifyPurpleumeSignature.php`](app/Http/Middleware/VerifyPurpleumeSignature.php) | Verifies `$request->getContent()` with `Purpleume\Webhook::verify`; `400` when it does not verify |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php) | Hands the verified event to `EventInbox` and answers `204` |
| [`app/Services/EventInbox.php`](app/Services/EventInbox.php) | `insertOrIgnore` of the event id and the job, in one transaction |
| [`app/Jobs/HandlePurpleumeEvent.php`](app/Jobs/HandlePurpleumeEvent.php) | The queued work of each event type: put your own work here |
| [`app/Console/Commands/CatchUp.php`](app/Console/Commands/CatchUp.php) | `php artisan purpleume:catch-up`: recovers missed events from `GET /v1/events` |
| [`database/migrations/`](database/migrations/) | `webhook_events` (primary key on the event id), `room_sessions`, `attendances`, and the queue's tables |
| [`tests/Feature/`](tests/Feature/) | Sends locally signed deliveries to the route, and runs the catch-up against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`docker-start.sh`](docker-start.sh), [`Caddyfile`](Caddyfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/) and the queue worker, and the settings for Render and Railway |

## Run it

You need PHP 8.3 or later with the `pdo_sqlite` and `sodium` extensions, [Composer](https://getcomposer.org/), a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/). Or Docker.

1. Install the packages and check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-laravel
   composer install
   cp .env.example .env
   php artisan key:generate
   php artisan test
   ```

2. Create the SQLite database:

   ```sh
   touch database/database.sqlite
   php artisan migrate
   ```

3. Start a tunnel to port 8000 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8000
   ```

4. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/api/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once, and put it in `.env` as `PURPLEUME_WEBHOOK_SECRET`.
5. Start the web server and, in a second terminal, the queue worker:

   ```sh
   php artisan serve
   php artisan queue:work
   ```

6. Send a test event from the dashboard. The server logs `accepted evt_... webhook.test (webhook)`, the worker `handled evt_... webhook.test`. Join a room, for example with the [quickstart](../quickstart/), to see attendance rows appear in the `attendances` table.

## How it works

1. **Outside CSRF.** The route is in `routes/api.php`, which has no session and no CSRF check: purpleUMe sends no CSRF token, and the signature decides what is trusted. If you put the route in `web.php`, add the path to the CSRF exceptions.
2. **The raw body.** `VerifyPurpleumeSignature` passes `$request->getContent()`, the body exactly as it arrived, to `Webhook::verify`. Laravel also decodes JSON bodies into `$request->all()`, but encoding that again gives other spacing and key order, and the signature does not match. The SDK computes `HMAC-SHA256(secret, "<t>.<body>")`, compares it with every `v1` of `Purpleume-Signature` using `hash_equals`, and checks that `t` is at most 5 minutes from the server's clock. Anything else gets `400`.
3. **Once per event id.** purpleUMe retries everything not answered `2xx` within 10 seconds, and deliveries can be resent with the same id. `EventInbox` runs `insertOrIgnore` on `webhook_events`, whose primary key is the event id; it returns `0` for a repeat, which is logged as a duplicate and answered `204`, so the retries stop.
4. **The id and the job together.** With the `database` queue, `HandlePurpleumeEvent::dispatch()` writes the job in the same transaction as the event id: either both are stored or neither, and an accepted event is never lost between the two.
5. **The job.** The worker runs it after the answer, with 5 tries. Each write is an `updateOrCreate` keyed by a session id (`participant.sid`, `room.sid`) and sets only that event's columns, so a job that runs twice, or a `participant.left` handled before its `participant.joined`, ends in the same row.
6. **Event types.** `room.*` and `participant.*` write rows, `moderation.flagged` goes to the log (notify your staff there), and every other type, including types added later, stays in `webhook_events`.
7. **Catch-up.** An endpoint that is down for about 24 hours, or disabled, does not get those events later. `purpleume:catch-up` reads `GET /v1/events` with `$client->events->listAll(since: ...)`, from 24 hours before the newest recorded event, and hands each event to the same `EventInbox`. The scheduler runs it every hour when `PURPLEUME_API_SECRET` is set.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the PHP packages without the development ones and runs as user `app` on `$PORT` (8080 by default). [`docker-start.sh`](docker-start.sh) migrates the SQLite file in `/var/lib/webhooks`, starts `php artisan queue:work` in the background, and runs FrankenPHP. `GET /healthz` answers 200 while the application is up.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `webhook-laravel/render.yaml`. It mounts a disk at `/var/lib/webhooks` and asks for `PURPLEUME_WEBHOOK_SECRET` and the optional `PURPLEUME_API_SECRET`.
- **Railway.** Create a service from this repository with the root directory `webhook-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a volume mounted at `/var/lib/webhooks`, set the variables, and give the service a public domain.

Then use `https://<your host>/api/webhooks/purpleume` as the endpoint's URL.

## Before you go live

- **The worker.** One container runs the web server and the worker so that they can share one SQLite file. With PostgreSQL or MySQL, and Redis for the queue, run `php artisan queue:work` as its own service (or Horizon) and scale the web service separately.
- **Failed jobs.** After 5 tries a job goes to `failed_jobs`. Watch it, and run `php artisan queue:retry all` once the cause is fixed.
- **The scheduler.** For the hourly catch-up, run `php artisan schedule:work` next to the worker, or `php artisan schedule:run` from cron. Run `php artisan purpleume:catch-up` by hand after an outage and after you enable a disabled endpoint.
- **Moderation flags.** Notify your staff from `HandlePurpleumeEvent` (a Laravel notification by mail or Slack, for example). Whether to remove someone automatically is your decision; moderation looks at video only, so audio and chat reports need their own path.
- **Secret rotation.** After `POST /v1/webhooks/{id}/rotate-secret`, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time; run `php artisan config:cache` again if you cache the configuration.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET` in the log, and `500` answers | Put the secret in `.env` or the service's environment; after `config:cache`, cache again |
| `Rejected a delivery: No signature ... matches the body` | The secret is not the one of this endpoint, or a proxy changed the body |
| `Rejected a delivery: The signature timestamp is outside the tolerance window` | The server's clock is more than 5 minutes off; synchronise it |
| `419` answers | The route is in `web.php` behind the CSRF check; keep it in `api.php` |
| `accepted` in the log but never `handled` | The queue worker is not running: start `php artisan queue:work` |
| `could not find driver` | Enable the `pdo_sqlite` extension of PHP |
| `Database file at path [...] does not exist` | Create it with `touch database/database.sqlite`, then `php artisan migrate` |
| `Set PURPLEUME_API_SECRET in .env to catch up` | Set an API key secret of the project that owns the endpoint |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the route with a database in memory: a signed join is recorded and handled once even when delivered twice, with the `database` queue the id and the job are written together, `participant.left` before `participant.joined` ends in the same row, sessions, flags, unknown and project-wide events are accepted, another secret, a 10-minute-old timestamp, a missing or malformed header and a re-encoded body get `400` and record nothing, and the catch-up records only what did not arrive. They need no purpleUMe account.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/#verify-a-webhook), [REST API](https://purpleume.com/docs/api/).
