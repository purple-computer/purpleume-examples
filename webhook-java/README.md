# Webhooks in Java (Spring Boot)

A purpleUMe webhook receiver in Spring Boot 4. There is no purpleUMe SDK for Java, so the signature check is written out in [`WebhookSignature.java`](src/main/java/com/example/webhooks/WebhookSignature.java), exactly as the [webhooks page](https://purpleume.com/docs/webhooks/#verify-the-signature) describes it. The controller takes the body as `byte[]`, verifies it before any JSON parser sees it, then records the event id and applies the event in one database transaction, and answers at once. A repeated delivery changes nothing. A participant flagged by moderation is removed from the room with a ban after the commit, and at start the app reads the events it missed from `GET /v1/events`.

| File | What it does |
| --- | --- |
| [`WebhookController.java`](src/main/java/com/example/webhooks/WebhookController.java) | `POST /webhooks/purpleume` and `GET /healthz`: the raw body, the signature check, then one call to `EventService` |
| [`WebhookSignature.java`](src/main/java/com/example/webhooks/WebhookSignature.java) | The `Purpleume-Signature` check: HMAC-SHA256 of `t.body`, every `v1`, a constant-time comparison, 5 minutes of tolerance |
| [`EventService.java`](src/main/java/com/example/webhooks/EventService.java) | The `@Transactional` method: the event id into `processed_events` (its primary key drops repeats), then the room sessions and attendees |
| [`schema.sql`](src/main/resources/schema.sql) | The three SQLite tables |
| [`FlaggedListener.java`](src/main/java/com/example/webhooks/FlaggedListener.java) | `moderation.flagged`: an `@Async @TransactionalEventListener` that removes the participant with a ban after the commit |
| [`CatchUp.java`](src/main/java/com/example/webhooks/CatchUp.java) | An `ApplicationRunner` that pages through `GET /v1/events` at start and passes each event to the same method |
| [`PurpleumeApi.java`](src/main/java/com/example/webhooks/PurpleumeApi.java) | A `RestClient` for the two REST calls |
| [`src/test/`](src/test/java/com/example/webhooks/) | JUnit: the signature check, and the whole app on a random port with its own SQLite file and a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint (with a disk for the database), the Railway settings, and the checks CI runs |

## Run it

You need JDK 21, a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/). The Maven wrapper (`./mvnw`) downloads Maven itself.

1. Check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-java
   ./mvnw test               # Windows: mvnw.cmd test
   ```

2. Start a tunnel to port 8080 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8080
   ```

3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once.
4. Start the receiver with the secret in the environment. To have flagged participants removed and missed events read at start, also set an API key secret (`pum_sk_...`) of the same project:

   ```sh
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_WEBHOOK_SECRET = "whsec_..."
   ./mvnw spring-boot:run
   ```

5. Send a test event from the dashboard, or with `curl -X POST https://api.purpleume.com/v1/webhooks/<webhook id>/test -H "Authorization: Bearer $PURPLEUME_API_SECRET"`. The log shows `accepted evt_... webhook.test`. Join a room, for example with the [quickstart](../quickstart/), to see `room.started`, `participant.joined` and the others, and look at the tables in `events.db`.

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webhook-java/render.yaml`; Render asks for the two values, mounts a disk at `/data` for the SQLite file, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from the repository with the root directory `webhook-java`, add the variables and a volume mounted at `/data`; [`railway.json`](railway.json) selects the Dockerfile and the health check. Then use the service's address followed by `/webhooks/purpleume` as the endpoint URL.

## How it works

1. **Raw body.** The controller method takes `@RequestBody byte[] body`, so Spring hands over the bytes as they arrived; Jackson reads them only after the check. A body that a JSON parser has read and written again has other bytes, and the signature no longer matches.
2. **Signature.** `WebhookSignature.verify` splits `Purpleume-Signature` at commas, takes `t` and every `v1` (there are two while a rotated secret overlaps the old one), computes `HMAC-SHA256(secret, "<t>.<raw body>")` with `javax.crypto.Mac`, and compares with `MessageDigest.isEqual`. `t` must be at most 5 minutes from the server's clock. A delivery that does not verify gets `400` and is not recorded; the log says why (`FORMAT`, `EXPIRED` or `MISMATCH`) and never prints the body.
3. **Once per event id, in one transaction.** `EventService.accept` is `@Transactional`. It inserts the event id with `ON CONFLICT (id) DO NOTHING`: when no row was inserted, the event was seen before, and the controller answers `200` so that the retries stop. Otherwise it applies the event in the same transaction, so an event cannot be marked done without its work, nor applied twice.
4. **The tables.** `room.started` and `room.finished` fill `room_sessions` (by `rm_...`, with the participant minutes), `participant.joined` and `participant.left` fill `attendees` (by `pa_...`, with the reason). Deliveries are not ordered, so each of them inserts or updates its row. Every other type, and types added later, is recorded in `processed_events` and answered `200`.
5. **Slow work after the answer.** `moderation.flagged` publishes a Spring application event. `FlaggedListener` runs after the commit (`@TransactionalEventListener`) on another thread (`@Async`) and calls `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`, so the delivery is answered without waiting for purpleUMe.
6. **Catching up.** With `PURPLEUME_API_SECRET` set, `CatchUp` reads `GET /v1/events?since=...` page by page at start: from a minute before the newest stored event, or from `PURPLEUME_CATCH_UP` ago (24 hours) when the table is empty. Each event goes through the same `accept`, so the ones already stored are skipped by their id.

## Before you go live

- **The database.** The SQLite file must outlast deploys: the Render Blueprint mounts a disk at `/data`. With several instances, use one database for all of them (PostgreSQL with the same primary key and `ON CONFLICT DO NOTHING`), so that two instances cannot both accept the same retry, and run `CatchUp` in one of them.
- **Catching up after a long outage.** `CatchUp` starts from the newest stored event. If deliveries kept arriving while some failed, read from the time the trouble started instead (`GET /v1/events?since=...`); events are kept for 30 days.
- **Failed work.** If the removal fails, the delivery was already answered and is not retried: the log has the error. For work that must happen, put it in a table that a worker retries.
- **Your rule for flagged video.** Removing whoever is flagged suits a random video chat; for a paid meeting you may prefer to tell a host. Change [`FlaggedListener.java`](src/main/java/com/example/webhooks/FlaggedListener.java). Moderation looks at video only.
- **Other endpoints.** If you add Spring Security for the rest of your app, leave `/webhooks/purpleume` open (`permitAll`) and out of CSRF protection: the signature is its authentication.
- **Secret rotation.** After `POST /v1/webhooks/{id}/rotate-secret`, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.
- **The secrets.** Keep both in the platform's environment or a secrets manager, never in `application.properties` or the image.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET` in the log, and `500` answers | Set the variable in the environment of the process and restart |
| `Rejected a delivery: MISMATCH` | The secret is not the one of this endpoint, or something between purpleUMe and the receiver changed the body |
| `Rejected a delivery: EXPIRED` | The server's clock is more than 5 minutes off; synchronise it |
| `Rejected a delivery: FORMAT` | The request has no `Purpleume-Signature` header: it did not come from purpleUMe |
| Nothing arrives | Check that the endpoint URL ends in `/webhooks/purpleume`, that the tunnel still runs, and that the endpoint is enabled. The endpoint's delivery log shows what your receiver answered |
| `Set PURPLEUME_API_SECRET to remove flagged participants` | Set an API key secret of the same project |
| `could not catch up from GET /v1/events` | The API key secret is wrong or of another project; the app runs on without catching up |
| `[SQLITE_CANTOPEN]` | The directory of `EVENTS_DB` does not exist or is not writable |

## Test

```sh
./mvnw test
```

runs the signature tests (the documented formula, a rotation with two `v1`, another secret, a re-encoded body, 5 minutes either way, malformed headers) and the endpoint tests on a random port with a SQLite file of their own: a signed event is applied once even when delivered twice, a forged, unsigned or old one gets `400` and is not recorded, an unknown type is accepted, `participant.left` before `participant.joined` still makes one row, a flagged participant is removed with `?ban=true` through the stand-in API, and catching up applies a missed event and skips a known one. They need no purpleUMe account. [`ci.sh`](ci.sh) runs the same tests and, where Docker is available, builds the image and checks `/healthz`.

More: [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/).
