# Webhooks in Elixir with Phoenix

A purpleUMe webhook receiver in Phoenix. Phoenix parses JSON before a controller runs, and a signature must be checked on the bytes as they arrived, so a small body reader keeps a copy of the raw body for the webhook path only. There is no purpleUMe SDK for Elixir: the `Purpleume-Signature` check is written out in [`signature.ex`](lib/webhook_elixir/signature.ex) as the [webhooks page](https://purpleume.com/docs/webhooks/#verify-the-signature) describes it, and tested against the SDKs' signature vectors. Each event id is applied once, the answer goes out at once, and a participant flagged by moderation is removed with a ban in a separate task. At start, the app reads the events it missed from `GET /v1/events`.

| File | What it does |
| --- | --- |
| [`lib/webhook_elixir_web/cache_body_reader.ex`](lib/webhook_elixir_web/cache_body_reader.ex) | The `body_reader` of `Plug.Parsers`: keeps the raw body in `conn.assigns.raw_body`, for `/webhooks/purpleume` only |
| [`lib/webhook_elixir_web/controllers/webhook_controller.ex`](lib/webhook_elixir_web/controllers/webhook_controller.ex) | `POST /webhooks/purpleume`: the signature check, one call to `Events.accept/1`, the answer |
| [`lib/webhook_elixir/signature.ex`](lib/webhook_elixir/signature.ex) | HMAC-SHA256 of `t.body` with `:crypto.mac`, every `v1`, `Plug.Crypto.secure_compare`, 5 minutes of tolerance |
| [`lib/webhook_elixir/events.ex`](lib/webhook_elixir/events.ex) | One GenServer: the event ids already handled, and the rooms in progress with who is in them, in any order of delivery |
| [`lib/webhook_elixir/flagged.ex`](lib/webhook_elixir/flagged.ex) | `moderation.flagged`: removes the participant with a ban, in a task under `Task.Supervisor` |
| [`lib/webhook_elixir/catch_up.ex`](lib/webhook_elixir/catch_up.ex), [`api.ex`](lib/webhook_elixir/api.ex) | Reads `GET /v1/events` at start, and the two REST calls with Erlang's `:httpc` |
| [`test/`](test) | The SDKs' signature vectors (`test/fixtures/`), deliveries through the whole endpoint, and the removal through a stand-in API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | A release (`mix release`) in a container, the Render Blueprint, the Railway settings and the checks CI runs |

## Run it

You need Elixir 1.17 or later on Erlang/OTP 26 or later, a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/).

1. Check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-elixir
   bash ci.sh
   ```

2. Start a tunnel to port 8080 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8080
   ```

3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once.
4. Start the receiver with the secret in the environment. To have flagged participants removed and missed events read at start, also set an API key secret (`pum_sk_...`) of the same project:

   ```sh
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a
   mix deps.get
   mix phx.server
   ```

5. Send a test event from the dashboard, or with `curl -X POST https://api.purpleume.com/v1/webhooks/<webhook id>/test -H "Authorization: Bearer $PURPLEUME_API_SECRET"`. The log shows `accepted evt_... webhook.test`. Join a room, for example with the [quickstart](../quickstart/), to see `user-42 joined standup (1 in the room)` and the others.

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webhook-elixir/render.yaml`; Render asks for the two values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from the repository with the root directory `webhook-elixir` and add the variables; [`railway.json`](railway.json) selects the Dockerfile and the health check. Then use the service's address followed by `/webhooks/purpleume` as the endpoint URL.

## How it works

1. **Raw body.** `Plug.Parsers` in [`endpoint.ex`](lib/webhook_elixir_web/endpoint.ex) gets `body_reader: {WebhookElixirWeb.CacheBodyReader, :read_body, []}`. The reader calls `Plug.Conn.read_body/2` as usual and, when `conn.request_path` is the webhook path, appends each chunk to `conn.assigns.raw_body`. The controller verifies those bytes; a body that a JSON parser read and wrote again has other bytes, and the signature no longer matches. A delivery sent with another content type is not read by the parser, so the controller reads it itself.
2. **Signature.** `Signature.verify/4` splits `Purpleume-Signature` at commas, takes `t` and every `v1` (there are two while a rotated secret overlaps the old one), computes `HMAC-SHA256(secret, "<t>.<raw body>")` with `:crypto.mac/4`, and compares with `Plug.Crypto.secure_compare/2`. `t` must be at most 5 minutes from the server's clock. A delivery that does not verify gets `400` and is not applied; the log says why (`format`, `expired` or `mismatch`) and never prints the body.
3. **No CSRF, no session.** The route is outside any pipeline: purpleUMe sends no CSRF token, no cookie and no particular `Accept` header. The signature is its authentication.
4. **Once per event id.** `Events.accept/1` is a `GenServer.call`: one process applies the events one after another. It looks the id up first; a repeat answers `:duplicate`, the controller still answers `200` so that the retries stop, and nothing changes. Because the process handles one message at a time, two copies of a retry that arrive at the same moment cannot both be applied.
5. **Out of order.** `participant.left` can arrive before `participant.joined`, and `room.finished` before `room.started`. What has ended is remembered by its sid, so a late start does not bring it back, and a `room.finished` of an old session does not end a new one with the same name.
6. **Quick 2xx.** The work done while the delivery waits is a lookup and a map update. Calls to other services run after the answer: `moderation.flagged` starts a task under `Task.Supervisor` that calls `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`. Every other type, and types added later, is recorded by id and answered `200`.
7. **Catching up.** With `PURPLEUME_API_SECRET` set, a task started next to the endpoint pages through `GET /v1/events?since=...` (the last `CATCH_UP_HOURS`, 24 by default) and passes each event to the same `Events.accept/1`, so the ones that also arrive as deliveries are applied once.
8. **No HTTP library.** The two REST calls use Erlang's `:httpc` with the operating system's CA certificates (`:public_key.cacerts_get/0`) and host name checks.

## Before you go live

- **Keep the event ids in your database.** This example keeps them, and the rooms, in memory: a restart forgets them (the catch-up reads the last day again), and two instances do not share them. In your app, insert the event id under a unique index (with Ecto, `on_conflict: :nothing` and a check that a row was inserted) and apply the event in the same transaction, so an event cannot be marked done without its work, nor applied twice.
- **Work that must happen.** The removal of a flagged participant runs after the answer and is not retried: the log has the error. For work that must happen, put it in a job queue such as Oban, in the same transaction as the event id.
- **Catching up after a long outage.** Events are kept for 30 days in `GET /v1/events`. Set `CATCH_UP_HOURS` to the length of the outage, or read from the time the trouble started.
- **Your rule for flagged video.** Removing whoever is flagged suits a random video chat; for a paid meeting you may prefer to tell a host. Change [`flagged.ex`](lib/webhook_elixir/flagged.ex). Moderation looks at video only.
- **Secret rotation.** After `POST /v1/webhooks/{id}/rotate-secret`, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.
- **The secrets.** Keep both in the platform's environment or a secrets manager, never in `config/*.exs` or the image.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET` in the log, and `500` answers | Set the variable in the environment of the process and restart |
| `Rejected a delivery: mismatch` | The secret is not the one of this endpoint, or something between purpleUMe and the receiver changed the body |
| `Rejected a delivery: expired` | The server's clock is more than 5 minutes off; synchronise it |
| `Rejected a delivery: format` | The request has no `Purpleume-Signature` header: it did not come from purpleUMe |
| Nothing arrives | Check that the endpoint URL ends in `/webhooks/purpleume`, that the tunnel still runs, and that the endpoint is enabled. The endpoint's delivery log shows what your receiver answered |
| `could not catch up from GET /v1/events` | The API key secret is wrong or of another project; the app runs on without catching up |
| `could not remove ...` | The API key secret is wrong or of another project, or the participant had already left |

## Test

```sh
bash ci.sh
```

gets the locked dependencies, checks the formatting, compiles with warnings as errors and runs `mix test`: the signature against the SDKs' vectors (each valid header made and accepted, a rotation with two `v1`, and the invalid ones refused for their reason), deliveries through the whole endpoint (a signed event applied once even when delivered twice; forged, unsigned, old or changed ones answered `400` and not applied; the bytes kept as sent; another content type; `participant.left` before `participant.joined`; an old `room.finished`; an unknown type; `500` without the secret), and the removal of a flagged participant with `ban=true` through a stand-in API on a local port. They need no purpleUMe account.

More: [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/).
