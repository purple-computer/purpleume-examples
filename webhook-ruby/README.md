# Webhooks in Ruby (Sinatra)

A purpleUMe webhook receiver in [Sinatra](https://sinatrarb.com/). There is no purpleUMe SDK for Ruby, so the signature check is written out in [`lib/signature.rb`](lib/signature.rb), exactly as the [webhooks page](https://purpleume.com/docs/webhooks/#verify-the-signature) describes it. The route reads `request.body` as raw bytes, verifies them before `JSON.parse` sees them, records the event id in SQLite (a repeat is answered `200` and skipped), answers at once and leaves the work to a background thread. The work keeps an attendance log: one row per room session and one per participant session, with the reason they left. At start, the receiver reads the events it missed from `GET /v1/events`.

Webhooks cost nothing. See [pricing](https://purpleume.com/pricing/) for the minutes they report.

| File | What it does |
| --- | --- |
| [`app.rb`](app.rb) | `POST /webhooks/purpleume` and `GET /healthz`: the raw body, the signature check, the record, the queue; and the worker thread |
| [`lib/signature.rb`](lib/signature.rb) | The `Purpleume-Signature` check: HMAC-SHA256 of `t.body`, every `v1`, a constant-time comparison, 5 minutes of tolerance |
| [`lib/event_store.rb`](lib/event_store.rb) | The SQLite file: `events` (its primary key drops repeats), `room_sessions` and `attendance`, and what each event type does to them |
| [`lib/catch_up.rb`](lib/catch_up.rb) | `GET /v1/events` with `Net::HTTP`, page by page, through the same table |
| [`config.ru`](config.ru) | The settings from the environment, the worker, the catch-up; Puma starts it |
| [`test/`](test/) | Minitest: the signature check, and the whole app with `Rack::Test`, signed deliveries and a stand-in for `GET /v1/events` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint (with a disk for the database), the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with Bundler, a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/). Puma compiles a C extension, so a C compiler must be installed.

1. Install the gems and check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-ruby
   bundle install
   bundle exec rake test
   ```

2. Start a tunnel to port 8080 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8080
   ```

3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once.
4. Start the receiver with the secret in the environment. To read missed events at start, also set an API key secret (`pum_sk_...`) of the same project:

   ```sh
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a
   bundle exec puma --port 8080 config.ru
   ```

5. Send a test event from the dashboard, or with `curl -X POST https://api.purpleume.com/v1/webhooks/<webhook id>/test -H "Authorization: Bearer $PURPLEUME_API_SECRET"`. The log shows `accepted evt_... webhook.test`. Join a room, for example with the [quickstart](../quickstart/), leave it, and look at the `attendance` table in `events.db`.

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webhook-ruby/render.yaml`; Render asks for the two values, mounts a disk at `/data` for the SQLite file, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from the repository with the root directory `webhook-ruby`, add the variables and a volume mounted at `/data`; [`railway.json`](railway.json) selects the Dockerfile and the health check. Then use the service's address followed by `/webhooks/purpleume` as the endpoint URL.

The image installs the gems in a build stage and runs Puma in one process on the slim Ruby image, as a user other than root.

## How it works

1. **Raw body.** The route reads `request.body` itself, before anything parses it, so the bytes are the ones purpleUMe signed. A hash parsed and written again as JSON has other bytes, and the signature no longer matches. Bodies over 64 KiB are refused with `413`.
2. **Signature.** `Signature.verify!` splits `Purpleume-Signature` at commas, takes `t` and every `v1` (there are two while a rotated secret overlaps the old one), computes `HMAC-SHA256(secret, "<t>.<raw body>")` with `OpenSSL::HMAC`, and compares with `Rack::Utils.secure_compare`, which takes the same time wherever the strings differ. `t` must be at most 5 minutes from the server's clock. A delivery that does not verify gets `400` and is not recorded; the log says why (`FORMAT`, `EXPIRED` or `MISMATCH`) and never prints the body.
3. **Once per event id.** The event goes into `events` with `ON CONFLICT (id) DO NOTHING`. When no row was inserted, the event was seen before, and the route answers `200 duplicate` so the retries stop.
4. **Answer, then work.** A new event's id goes on a `Thread::Queue` and the route answers `200`; purpleUMe waits at most 10 seconds. The worker thread applies each event and marks it handled in one transaction. If the process stops in between, the event is still unhandled in the table, and the next start queues it again. Run Puma in single mode (no `--workers`), so the queue and its thread live in the process that serves the route.
5. **The tables.** `room.started` and `room.finished` fill `room_sessions` (by `rm_...`, with the participant minutes); `participant.joined` and `participant.left` fill `attendance` (by `pa_...`, with the reason and the seconds in the room). Deliveries are not ordered, so each event fills in its own columns of the row, whichever arrives first. Every other type, and types added later, is recorded and answered `200`.
6. **Catching up.** With `PURPLEUME_API_SECRET` set, [`lib/catch_up.rb`](lib/catch_up.rb) reads `GET /v1/events?since=...` page by page at start: from a minute before the newest stored event, or from `PURPLEUME_CATCH_UP_HOURS` ago (24) when the table is empty. Each event goes through the same table, so those already stored are skipped by their id.

## Before you go live

- **The database.** The SQLite file must outlast deploys: the Render Blueprint mounts a disk at `/data`. With several instances, use one database for all of them (PostgreSQL with the same primary key and `ON CONFLICT DO NOTHING`), so that two instances cannot both accept the same retry, and run the catch-up in one of them. For more work per event than a few writes, a job queue such as Sidekiq can take the place of the thread.
- **Catching up after a long outage.** The catch-up starts from the newest stored event. If deliveries kept arriving while some failed, read from the time the trouble started instead; events are kept for 30 days. On a busy project the first catch-up lists many events: set `PURPLEUME_CATCH_UP_HOURS` to what you need.
- **Your own work.** Put it in `apply` in [`lib/event_store.rb`](lib/event_store.rb), or after it in the worker. Write it so that running it twice does no harm.
- **Attendance for your pages.** `EventStore#attendance(room)` gives who was in a room and why they left. Serve it from your own routes, behind your sign-in.
- **Other routes.** If you add this route to an app with a CSRF or sign-in middleware, leave `/webhooks/purpleume` out of it: the signature is its authentication.
- **Secret rotation.** After `POST /v1/webhooks/{id}/rotate-secret`, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.
- **The secrets.** Keep both in the platform's environment or a secrets manager, never in the image or the repository.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET` in the log, and `500` answers | Set the variable in the environment of the process and restart |
| `Rejected a delivery: MISMATCH` | The secret is not the one of this endpoint, or something between purpleUMe and the receiver changed the body |
| `Rejected a delivery: EXPIRED` | The server's clock is more than 5 minutes off; synchronise it |
| `Rejected a delivery: FORMAT` | The request has no `Purpleume-Signature` header: it did not come from purpleUMe |
| `413` answers | A body over 64 KiB: it did not come from purpleUMe |
| Nothing arrives | Check that the endpoint URL ends in `/webhooks/purpleume`, that the tunnel still runs, and that the endpoint is enabled. The endpoint's delivery log shows what your receiver answered |
| `could not catch up from GET /v1/events: GET /v1/events answered 401` | The API key secret is wrong or of another project; the receiver runs on without catching up |
| `accepted` lines but never `handled` | Puma runs with `--workers`: run it in single mode |
| `Gem::Ext::BuildError` for `puma` | Install a C compiler (`build-essential` on Debian and Ubuntu, Xcode command line tools on macOS) |

## Test

```sh
bundle exec rake test
```

runs the signature tests (the documented formula, a rotation with two `v1`, another secret, a body with one space more, 5 minutes either way, malformed headers) and the app tests with `Rack::Test` and an in-memory database: `/healthz`, `500` without a secret, a signed event recorded and queued once even when delivered twice, a forged, unsigned, old or changed one answered `400` with nothing recorded, an unknown type accepted, a body over 64 KiB refused, attendance filled from events that arrive out of order, unhandled events found again after a restart, and the catch-up reading two pages through a stand-in and queueing only the event the webhook missed. They need no purpleUMe account. [`ci.sh`](ci.sh) runs the same tests with the locked gems and, where Docker is available, builds the image and checks `/healthz`.

More: [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/).
