# Webhooks in Django

A purpleUMe webhook receiver as one Django view. It verifies the signature on `request.body` with the [Python SDK](https://pypi.org/project/purpleume/), stores each event id once under a unique constraint, and turns room and participant events into rows you can browse in the Django admin: room sessions, attendance, and moderation flags to review.

| File | What it does |
| --- | --- |
| [`webhooks/views.py`](webhooks/views.py) | `POST /webhooks/purpleume` (verifies, stores, answers) and `GET /healthz` |
| [`webhooks/events.py`](webhooks/events.py) | `record_event`: the event id and the event's work in one transaction; what each event type writes |
| [`webhooks/models.py`](webhooks/models.py) | `WebhookEvent` (unique `event_id`), `RoomSession`, `Attendance`, `ModerationFlag` |
| [`webhooks/admin.py`](webhooks/admin.py) | The admin lists, with filters, and a "reviewed" box for flags |
| [`webhooks/management/commands/purpleume_catch_up.py`](webhooks/management/commands/purpleume_catch_up.py) | `python manage.py purpleume_catch_up`: recovers missed events from `GET /v1/events` |
| [`config/settings.py`](config/settings.py) | Settings from environment variables, SQLite, WhiteNoise for the admin's files |
| [`tests/test_webhooks.py`](tests/test_webhooks.py) | Sends locally signed deliveries to the view |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | gunicorn in a container, and the settings for Render and Railway |

## Run it

You need Python 3.12 or later, a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/).

1. Install the packages and check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-django
   python -m venv .venv
   . .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements-dev.txt
   pytest
   ```

2. Create the database and an admin user:

   ```sh
   cp .env.example .env
   python manage.py migrate
   python manage.py createsuperuser
   ```

3. Start a tunnel to port 8000 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8000
   ```

4. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once. Put it in `.env` as `PURPLEUME_WEBHOOK_SECRET`, add the tunnel's host name to `DJANGO_ALLOWED_HOSTS`, and set `DJANGO_DEBUG=1`.
5. Start Django:

   ```sh
   python manage.py runserver
   ```

6. Send a test event from the dashboard. The console shows `handled evt_... webhook.test (webhook)`. Join a room, for example with the [quickstart](../quickstart/), and open http://localhost:8000/admin/ to see the room session and the attendance rows.

## How it works

1. **The raw body.** The view reads `request.body`, the bytes exactly as sent, and passes it with `request.headers` to `verify_webhook_request`. It does not touch `request.POST` or `json.loads` before: a body parsed and written again has other bytes, and the signature no longer matches. The SDK checks `HMAC-SHA256(secret, "<t>.<raw body>")` against every `v1` in `Purpleume-Signature` in constant time, and that `t` is at most 5 minutes from the server's clock. What does not verify gets `400`.
2. **CSRF.** purpleUMe has no CSRF token, so the view is `@csrf_exempt` and `@require_POST`. The signature decides which requests are trusted; the admin keeps Django's CSRF protection.
3. **Once per event id.** purpleUMe retries everything not answered `2xx` within 10 seconds, and deliveries can be resent with the same id. `record_event` inserts a `WebhookEvent` with a unique `event_id`; a repeat raises `IntegrityError`, is logged as a duplicate and answered `200`, so the retries stop. Two workers that receive the same retry at the same moment cannot both insert it.
4. **One transaction.** The insert and the event's work run in one `transaction.atomic()`. If the work fails, both roll back, the view answers `500`, and purpleUMe delivers the event again later.
5. **Out of order.** `participant.left` can arrive before `participant.joined`. Each event sets only its own fields of the `Attendance` row, keyed by the participant's session id (`sid`), so the row ends the same in either order. `RoomSession` works the same way with the room's `sid`.
6. **Everything else.** `webhook.test`, `track.*`, `usage.free_tier_threshold` and event types added later are kept in `WebhookEvent` and answered `200`.
7. **Catch-up.** An endpoint that is down for about 24 hours, or disabled, does not get those events later. `purpleume_catch_up` pages through `GET /v1/events` with `Client.events.list_all`, from 24 hours before the newest stored event, and passes each event to the same `record_event`; what already arrived is skipped.

## Before you go live

- **The database.** SQLite in one file suits one instance with a disk: the Render Blueprint mounts one at `/data`. With several instances, use PostgreSQL; the unique constraint on `event_id` then de-duplicates across all of them.
- **Slow work.** The view answers after the transaction, so keep `handle` quick. Calling other services (removing a flagged participant with the REST API, sending e-mail) belongs in a task queue such as Celery, started with `transaction.on_commit` so the task never runs for an event that was rolled back.
- **Catch-up on a schedule.** Run `python manage.py purpleume_catch_up` from cron, Celery beat or a Render cron job, and after you enable a disabled endpoint. It needs `PURPLEUME_API_SECRET`.
- **The admin.** Set `DJANGO_SECRET_KEY` (the Render Blueprint generates one), create the admin user with `python manage.py createsuperuser` in the service's shell, and keep `DJANGO_DEBUG` empty in production.
- **Moderation flags.** They are stored for review here. Whether to remove someone automatically is your decision; moderation looks at video only, so audio and chat reports need their own path in your application.
- **Secret rotation.** After `POST /v1/webhooks/{id}/rotate-secret`, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET` in the log, and `500` answers | Put the secret in `.env` or the service's environment and restart |
| `Rejected a delivery: mismatch` | The secret is not the one of this endpoint, or a proxy changed the body |
| `Rejected a delivery: expired` | The server's clock is more than 5 minutes off; synchronise it |
| `Rejected a delivery: format` | The request has no `Purpleume-Signature` header: it did not come from purpleUMe |
| `400 Bad Request` with `DisallowedHost` in the log | Add the host name to `DJANGO_ALLOWED_HOSTS` |
| `no such table: webhooks_webhookevent` | Run `python manage.py migrate` |
| The admin has no styles in production | The Docker image runs `collectstatic`; without Docker, run it yourself |
| `Set PURPLEUME_API_SECRET` from the catch-up | Set an API key secret of the project that owns the endpoint |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the view with a test database: a signed join is stored once even when delivered twice, `participant.left` before `participant.joined` ends in the same row, room sessions and flags are written, unknown types are accepted, another secret, a 10-minute-old timestamp, a missing or malformed header and a re-encoded body get `400` and store nothing, a failing handler stores nothing so the retry works, and the catch-up stores only what did not arrive. They need no purpleUMe account.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/#verify-a-webhook), [REST API](https://purpleume.com/docs/api/).
