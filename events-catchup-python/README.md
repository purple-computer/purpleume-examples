# Catch up on missed webhook events, in Python

A Python job that reads `GET /v1/events` from where it stopped and runs every event your webhook endpoint did not handle through the same handler, oldest first, each one once. Webhook deliveries are retried, but events that occur while an endpoint is disabled are never delivered, and a receiver that is down for longer loses them. purpleUMe keeps a project's events for 30 days; `catch_up()` in [`catchup.py`](catchup.py) reads them again with the [`purpleume`](https://pypi.org/project/purpleume/) package. The FastAPI app in [`app.py`](app.py) is the webhook receiver too, so both paths share one handler and one list of the events already handled.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Reading events is not metered: purpleUMe counts minutes while people are in rooms. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=events-catchup-python&project-name=events-catchup-python&repository-name=events-catchup-python&env=PURPLEUME_API_SECRET,CRON_SECRET,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20cron%20secret%20of%2016%20or%20more%20characters%2C%20and%20an%20Upstash%20Redis%20database%20for%20the%20position&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fevents-catchup-python%23run-it)

The button copies this folder to your GitHub account and asks for four values; Vercel finds the FastAPI `app` in `app.py` and installs `requirements.txt`, and [`vercel.json`](vercel.json) has Vercel Cron call `GET /api/catchup` once a day, the most often the Hobby plan allows (change the schedule on Pro). A Vercel function keeps no files, so on Vercel the position lives in [Upstash Redis](https://upstash.com/). [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, where it catches up by itself every minute and keeps SQLite on a volume. Run one instance.

| File | What it does |
| --- | --- |
| [`catchup.py`](catchup.py) | `catch_up()`: asks `client.events.list(since=..., cursor=..., limit=200)` page by page and hands new events to `handle_once()`; `python catchup.py` runs it once (for cron) |
| [`store.py`](store.py) | The position and the ids handled: SQLite (`processed_events` and `state`), or Upstash Redis over its REST API |
| [`handlers.py`](handlers.py) | What to do with each event: put your own work here |
| [`app.py`](app.py) | `POST /webhooks/purpleume`, `GET /api/catchup` (with `CRON_SECRET`), `GET /api/status`, `GET /healthz`, and the loop every `POLL_INTERVAL` |
| [`test_catchup.py`](test_catchup.py) | Tests against a fake events API that pages two events at a time, and webhook deliveries signed with `sign_webhook` |
| [`vercel.json`](vercel.json), [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The cron schedule on Vercel; the container and the settings for Railway |

## Run it

You need Python 3.11 or later and a purpleUMe account with a project.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/events-catchup-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and catch up once. With no `events.db` yet, it reads the last 24 hours:

   ```sh
   python catchup.py
   ```

   Each event is a log line (`event id=... type=participant.left ... room=... identity=... reason=left`), and the last line sums up: `{"since": ..., "pages": 3, "listed": 486, "handled": 486, "alreadyHandled": 0, "handledByType": {...}}`.

4. Join a room of the same project and leave it, for example with the [quickstart](../quickstart/). Run `python catchup.py` again: it handles `room.started`, `participant.joined`, `participant.left` (with the reason) and `room.finished`, and counts the events it had handled before as `alreadyHandled`. Run it a third time: `handled` is 0 unless something else happened.
5. To run the web app, set a `CRON_SECRET` of 16 or more characters and start it:

   ```sh
   python app.py
   curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/catchup
   curl http://localhost:3000/api/status
   ```

6. To receive webhooks too, create an endpoint in the dashboard that points at `https://<your host>/webhooks/purpleume` and put its signing secret in `PURPLEUME_WEBHOOK_SECRET`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | | Required. The API key secret of the project |
| `CRON_SECRET` | | Required for `GET /api/catchup`, 16 or more characters. Vercel Cron sends it by itself |
| `PURPLEUME_WEBHOOK_SECRET` | | Optional. The signing secret of the endpoint for `/webhooks/purpleume` |
| `DATABASE_PATH` | `events.db` | The SQLite file (`/data/events.db` in the image) |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | | Use Upstash Redis instead of SQLite; required on Vercel |
| `POLL_INTERVAL` | unset (`60` in the image) | Seconds between catch-ups on a server that keeps running, 10 or more |
| `PORT` | `3000` | The port of `python app.py` (8080 in the image) |

`python catchup.py --since 2026-12-01T00:00:00Z` reads from a time of your choice instead of the saved position, for example after restoring a backup.

## How it works

1. **Reading.** `client.events.list(since=..., cursor=..., limit=200)` is the SDK's call for `GET /v1/events`. `since` is an aware `datetime`. Events come oldest first. Each page has a `next_cursor` that leads to the next page of the same list; it is `None` on the last page, and then the run is done.
2. **The position.** A cursor belongs to the list that returned it, so the next run does what the [webhooks docs](https://purpleume.com/docs/webhooks/) describe: it remembers the `created` time of the newest event it has read (`caught_up` in the `state` table), asks again from that time minus 10 minutes, and skips the ids it has handled. The look-back also picks up an event stored a little after its `created` time. The first run reads the last 24 hours, and no run asks for more than 30 days.
3. **Each event once.** `handle_once()` is the one way into the handlers. With SQLite, it checks `processed_events`, runs the handler and inserts the id in one transaction: when the handler raises, nothing is stored, the run stops there and the next run tries again. Ids older than the next start are deleted, so the table stays small.
4. **Webhooks too.** `POST /webhooks/purpleume` reads the raw body, checks it with `verify_webhook` (400 when the signature does not match), and calls the same `handle_once()`, answering 204, or 500 so that purpleUMe retries. A webhook does not move the position: an event missed before it must still be read. Repeated and out-of-order deliveries are absorbed by the ids.
5. **When it runs.** `python catchup.py` from cron; `GET /api/catchup` from Vercel Cron or by hand after an incident, checked against `CRON_SECRET` in constant time; or the app's own loop every `POLL_INTERVAL` seconds. One run at a time per process.
6. **Status.** `GET /api/status` shows counts and times only: the position, where the next run starts, the number of ids remembered, and the last run by event type. No room names or identities.

## Before you go live

- **Keep the ids with your data.** Here the handlers only log. In your app, put `processed_events` and `state` in the database your handlers write to, and pass the handler that database's transaction, so the handler's changes and the id commit together.
- **Upstash and your database are two places.** With Redis, a crash between the handler and storing the id runs that handler again on the next run. Write handlers so that a second run changes nothing, for example with an upsert keyed by the event id.
- **A disk or a database.** On Railway, the container's files go with each deploy; mount a volume at `/data`, or the service starts again from the last 24 hours and handles those events again.
- **One instance.** Two would read the same events; with SQLite each has its own list of ids. Use one instance, or a shared database with a lock.
- **How late is late.** On Vercel's Hobby plan the cron runs once a day; on Railway, every minute. For things that must happen within a second, such as removing someone after a moderation flag, receive webhooks and keep this as the second path.
- **Read only towards purpleUMe.** The job reads events and changes your own data. It never closes rooms or removes people because of old events: the room has moved on since then.
- **Order.** Handlers get events in the order the API returns them. Compare event times rather than assume the last call wins: a replayed `participant.joined` must not reopen a session that a later `room.finished` closed.
- **Older than 30 days.** Events are kept for 30 days. What happened before that cannot be recovered.
- **Personal data.** Events carry identities, names and token metadata. Decide how long your logs and your database keep them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Add it to `.env`, or to the environment of the service |
| `PURPLEUME_API_SECRET is not an API key secret` | Copy the whole secret, `pum_sk_` included |
| `Set CRON_SECRET to 16 or more characters` | Add it, also on Vercel, where Cron uses it |
| `On Vercel, set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN` | Create an Upstash Redis database and add both values |
| `unauthorized` | The key was revoked, or belongs to another project |
| `handled` is 0 every time | Nothing happened in the project since the last run; join a room of the same project |
| The same events are handled after each deploy | The SQLite file was lost: see "A disk or a database" |
| The webhook route answers 400 | The signing secret does not match the endpoint, or something between purpleUMe and the app changed the body |
| The webhook route answers 404 | `PURPLEUME_WEBHOOK_SECRET` is not set |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests against a fake events API that pages two events at a time: the first run (the last 24 hours, following the cursor), the next run from the saved position with nothing handled twice, a handler that fails and is tried again, the 30-day limit, forgetting old ids, the Upstash store with a fake Redis, the webhook route with signed, repeated, tampered and wrongly signed deliveries, an event that came by webhook and is skipped by the catch-up, `/api/catchup` with and without `CRON_SECRET`, and `/api/status`. No request goes to purpleUMe.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
