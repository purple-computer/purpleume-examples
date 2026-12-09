# Webhooks in Rust (axum)

A purpleUMe webhook receiver in Rust with [axum](https://docs.rs/axum). There is no purpleUMe SDK for Rust, so the signature check is written out in [`src/signature.rs`](src/signature.rs), exactly as the [webhooks page](https://purpleume.com/docs/webhooks/#verify-the-signature) describes it. The handler takes the body as `Bytes`, verifies it before `serde_json` sees it, records the event id in SQLite (a repeat is answered `200` and skipped), answers at once and leaves the work to a background task. The work keeps two tables up to date from the events alone: the rooms that are open, and the tracks being published in them. At start, the receiver reads the events it missed from `GET /v1/events`.

Webhooks cost nothing. See [pricing](https://purpleume.com/pricing/) for the minutes they report.

| File | What it does |
| --- | --- |
| [`src/webhook.rs`](src/webhook.rs) | `POST /webhooks/purpleume` and `GET /healthz`: the raw body, the signature check, the record, the queue; and the worker task |
| [`src/signature.rs`](src/signature.rs) | The `Purpleume-Signature` check: HMAC-SHA256 of `t.body`, every `v1`, a constant-time comparison, 5 minutes of tolerance |
| [`src/store.rs`](src/store.rs) | The SQLite file: `events` (its primary key drops repeats), `live_rooms` and `live_tracks`, and what each event type does to them |
| [`src/catchup.rs`](src/catchup.rs) | `GET /v1/events` with `reqwest`, page by page, through the same table |
| [`src/main.rs`](src/main.rs) | The settings from the environment, the worker, the catch-up and the server |
| [`tests/`](tests/) | The signature check, and the whole router in memory with signed deliveries and a stand-in for `GET /v1/events` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint (with a disk for the database), the Railway settings, and the checks CI runs |

## Run it

You need Rust 1.85 or later ([rustup](https://rustup.rs/)), a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/). SQLite is compiled into the binary, so a C compiler must be installed (it is on most systems that have Rust).

1. Check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-rust
   cargo test
   ```

2. Start a tunnel to port 8080 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8080
   ```

3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once.
4. Start the receiver with the secret in the environment. To read missed events at start, also set an API key secret (`pum_sk_...`) of the same project:

   ```sh
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_WEBHOOK_SECRET = "whsec_..."
   cargo run
   ```

5. Send a test event from the dashboard, or with `curl -X POST https://api.purpleume.com/v1/webhooks/<webhook id>/test -H "Authorization: Bearer $PURPLEUME_API_SECRET"`. The log shows `accepted evt_... webhook.test`. Join a room, for example with the [quickstart](../quickstart/), and turn the camera off and on: each `handled` line shows how many rooms are open and how many tracks are live.

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webhook-rust/render.yaml`; Render asks for the two values, mounts a disk at `/data` for the SQLite file, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from the repository with the root directory `webhook-rust`, add the variables and a volume mounted at `/data`; [`railway.json`](railway.json) selects the Dockerfile and the health check. Then use the service's address followed by `/webhooks/purpleume` as the endpoint URL.

The image builds the binary with Cargo and runs it on distroless as a user other than root.

## How it works

1. **Raw body.** The handler takes `HeaderMap` and `Bytes`, so axum hands over the body as it arrived. The `Json` extractor would parse it, and a body serialised again has other bytes, so the signature would no longer match. `DefaultBodyLimit` refuses bodies over 64 KiB on this route.
2. **Signature.** `signature::verify` splits `Purpleume-Signature` at commas, takes `t` and every `v1` (there are two while a rotated secret overlaps the old one), computes `HMAC-SHA256(secret, "<t>.<raw body>")` with the `hmac` and `sha2` crates, and compares with `verify_slice`, which takes constant time. `t` must be at most 5 minutes from the server's clock. A delivery that does not verify gets `400` and is not recorded; the log says why (`FORMAT`, `EXPIRED` or `MISMATCH`) and never prints the body.
3. **Once per event id.** The event goes into `events` with `ON CONFLICT (id) DO NOTHING`. When no row was inserted, the event was seen before, and the handler answers `200 duplicate` so the retries stop. SQLite runs on a blocking thread (`spawn_blocking`), not on the async workers.
4. **Answer, then work.** A new event's id goes on a `tokio::sync::mpsc` channel and the handler answers `200`; purpleUMe waits at most 10 seconds. The worker task applies each event and marks it handled in one transaction. If the process stops in between, the event is still unhandled in the table, and the next start queues it again.
5. **The tables.** `room.started` and `room.finished` fill `live_rooms` (by `rm_...`, with the participant minutes); `track.published` and `track.unpublished` fill `live_tracks` (by `tr_...`, with the identity and the source). Deliveries are not ordered: each write keeps the newer event by `created`, an unpublish wins a tie, and a room that has finished has no live tracks even if a late `track.published` arrives. Every other type, and types added later, is recorded and answered `200`.
6. **Catching up.** With `PURPLEUME_API_SECRET` set, [`src/catchup.rs`](src/catchup.rs) reads `GET /v1/events?since=...` page by page at start: from a minute before the newest stored event, or from `PURPLEUME_CATCH_UP_HOURS` ago (24) when the table is empty. Each event goes through the same table, so those already stored are skipped by their id.

## Before you go live

- **The database.** The SQLite file must outlast deploys: the Render Blueprint mounts a disk at `/data`. With several instances, use one database for all of them (PostgreSQL with the same primary key and `ON CONFLICT DO NOTHING`, for example through `sqlx`), so that two instances cannot both accept the same retry, and run the catch-up in one of them.
- **Catching up after a long outage.** The catch-up starts from the newest stored event. If deliveries kept arriving while some failed, read from the time the trouble started instead; events are kept for 30 days. On a busy project the first catch-up lists many events: set `PURPLEUME_CATCH_UP_HOURS` to what you need.
- **Status for your pages.** `Store::open_rooms` and `Store::live_tracks` give the open rooms and who is sending camera, microphone or screen. Serve them from your own routes, behind your sign-in. A table built from webhooks can drift if a delivery is lost for good; for a live room, compare with the participants list of the REST API (`GET /v1/rooms/{room}/participants`) when you need certainty.
- **Your own work.** Put it in `apply` in [`src/store.rs`](src/store.rs), or after it in the worker. Write it so that running it twice does no harm.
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
| `could not catch up from GET /v1/events: ... 401` | The API key secret is wrong or of another project; the receiver runs on without catching up |
| `cannot open events.db` | The directory of `EVENTS_DB` does not exist or is not writable |
| `error: linker cc not found` or `failed to run custom build command for libsqlite3-sys` | Install a C compiler (`build-essential` on Debian and Ubuntu, Xcode command line tools on macOS) |

## Test

```sh
cargo test
```

runs the signature tests (the documented formula, a rotation with two `v1`, another secret, a body with one space more, 5 minutes either way, malformed headers) and the router tests in memory: a signed event recorded and queued once even when delivered twice, a forged, unsigned, old or changed one answered `400` with nothing recorded, an unknown type accepted, a body over 64 KiB refused, the live tracks following events that arrive out of order and a finished room keeping no tracks, unhandled events found again after a restart, and the catch-up reading two pages through a stand-in and queueing only the event the webhook missed. They need no purpleUMe account. [`ci.sh`](ci.sh) runs the same tests with the locked dependencies and, where Docker is available, builds the image and checks `/healthz`.

More: [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/).
