# Webhooks in C# (ASP.NET Core)

A purpleUMe webhook receiver as an ASP.NET Core minimal API. There is no purpleUMe SDK for .NET, so the signature check is written out in [`WebhookSignature.cs`](WebhookReceiver/WebhookSignature.cs), exactly as the [webhooks page](https://purpleume.com/docs/webhooks/#verify-the-signature) describes it. The endpoint verifies the raw body, records each event id once in SQLite, answers `202` at once, and a `BackgroundService` does the work. A participant flagged by moderation is removed from the room with a ban.

| File | What it does |
| --- | --- |
| [`WebhookReceiver/Program.cs`](WebhookReceiver/Program.cs) | `POST /webhooks/purpleume` and `GET /healthz`: reads the body as bytes, verifies it, records the id, queues the event |
| [`WebhookReceiver/WebhookSignature.cs`](WebhookReceiver/WebhookSignature.cs) | The `Purpleume-Signature` check: HMAC-SHA256 of `t.body`, constant-time comparison, 5 minutes of tolerance |
| [`WebhookReceiver/EventStore.cs`](WebhookReceiver/EventStore.cs) | The SQLite table of received events; its primary key on the event id drops repeats |
| [`WebhookReceiver/EventWorker.cs`](WebhookReceiver/EventWorker.cs) | A bounded `Channel` and the `BackgroundService` that reads it, and picks up what was not handled before a restart |
| [`WebhookReceiver/WebhookActions.cs`](WebhookReceiver/WebhookActions.cs) | What to do with each event type: put your own work here |
| [`WebhookReceiver/PurpleumeApi.cs`](WebhookReceiver/PurpleumeApi.cs) | A typed `HttpClient` for one REST call: remove a participant with a ban |
| [`WebhookReceiver.Tests/`](WebhookReceiver.Tests/) | xUnit tests of the signature check and of the whole endpoint, in memory |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, and the settings for Render and Railway |

## Run it

You need the [.NET 8 SDK](https://dotnet.microsoft.com/download) or later, a purpleUMe account, and a tunnel that gives your computer a public `https://` address, for example [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/).

1. Check the receiver without purpleUMe. The tests sign deliveries themselves:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webhook-csharp
   dotnet test
   ```

2. Start a tunnel to port 8080 and note its `https://` address:

   ```sh
   cloudflared tunnel --url http://localhost:8080
   ```

3. In the [dashboard](https://dashboard.purpleume.com/), add a webhook endpoint to your project with the tunnel's address followed by `/webhooks/purpleume`. Copy its signing secret (`whsec_...`); it is shown only once.
4. Start the receiver with the secret in the environment. To have flagged participants removed, also set an API key secret (`pum_sk_...`) of the same project:

   ```sh
   cp .env.example .env      # then fill in the values
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_WEBHOOK_SECRET = "whsec_..."
   dotnet run --project WebhookReceiver
   ```

5. Send a test event from the dashboard, or with `curl -X POST https://api.purpleume.com/v1/webhooks/<webhook id>/test -H "Authorization: Bearer $PURPLEUME_API_SECRET"`. The log shows `accepted evt_... webhook.test`, then `handled evt_...`. Join a room, for example with the [quickstart](../quickstart/), to see `room.started`, `participant.joined` and the others.

## How it works

1. **Raw body.** The endpoint copies `Request.Body` into a byte array itself; nothing binds or parses the body before the check. A body that a JSON parser has read and written again has other bytes, and the signature no longer matches.
2. **Signature.** `WebhookSignature.Verify` splits `Purpleume-Signature` at commas, takes `t` and every `v1` (there are two while a rotated secret overlaps the old one), computes `HMAC-SHA256(secret, "<t>.<raw body>")`, and compares it with `CryptographicOperations.FixedTimeEquals`. `t` must be at most 5 minutes from the server's clock. A delivery that does not verify gets `400` and is not recorded.
3. **Once per event id.** purpleUMe retries everything that is not answered `2xx` within 10 seconds, and a delivery can be resent with the same id. `INSERT ... ON CONFLICT (id) DO NOTHING` lets the first copy in; a repeat is answered `200` and skipped, so the retries stop.
4. **Answer first, work later.** The accepted event goes into a bounded `Channel<StoredEvent>` and the endpoint answers `202`. `EventWorker`, a `BackgroundService`, reads the channel and calls `WebhookActions`.
5. **After a restart.** A row is marked handled only after its work is done. Events still in the channel when the process stops keep an unmarked row with their body, and the worker handles those rows first when it starts again.
6. **Event types.** `WebhookActions` logs room and participant events, removes a flagged participant with `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`, and accepts every other type, including types added later.

## Before you go live

- **The SQLite file.** It must outlast deploys and restarts: the Render Blueprint mounts a disk at `/data`. With several instances, use one database for all of them (the same primary key on the event id in PostgreSQL or SQL Server), so that two instances cannot both accept the same retry.
- **Missed events.** An endpoint that is down for about 24 hours, or disabled, does not get those events later. Read them with `GET /v1/events?since=...` after an outage and pass the ones whose id is not in the table to the same `TryAdd` and channel.
- **Failed work.** A handler that throws leaves its row unmarked; it runs again at the next start, because the delivery was already answered and purpleUMe does not retry it. For work that must be retried sooner, use a queue with retries (a database table polled by the worker, or a message broker).
- **Your rule for flagged video.** Removing whoever is flagged suits a random video chat; for a paid meeting you may prefer to tell a host. Change `OnFlaggedAsync` in [`WebhookActions.cs`](WebhookReceiver/WebhookActions.cs). Moderation looks at video only: reports about audio or chat need their own path in your application.
- **Order.** Deliveries are not ordered: `participant.left` can arrive before `participant.joined`. Use `created` and the session ids (`sid`).
- **Secret rotation.** After `POST /v1/webhooks/{id}/rotate-secret`, deliveries carry both signatures for 24 hours. Change `PURPLEUME_WEBHOOK_SECRET` within that time.
- **The secrets.** Keep both in the platform's environment or a key vault, never in `appsettings.json` or the image.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_WEBHOOK_SECRET` in the log, and `500` answers | Set the variable in the environment of the process and restart |
| `Rejected a delivery: Mismatch` | The secret is not the one of this endpoint, or something between purpleUMe and the receiver changed the body |
| `Rejected a delivery: Expired` | The server's clock is more than 5 minutes off; synchronise it |
| `Rejected a delivery: Format` | The request has no `Purpleume-Signature` header: it did not come from purpleUMe |
| Nothing arrives | Check that the endpoint URL ends in `/webhooks/purpleume`, that the tunnel still runs, and that the endpoint is enabled. The endpoint's delivery log shows what your receiver answered |
| `Set PURPLEUME_API_SECRET to remove flagged participants` | Set an API key secret of the same project to have flagged participants removed |
| `SQLite Error 14: 'unable to open database file'` | The directory of `EVENTS_DB` does not exist or is not writable |

## Test

```sh
dotnet test
```

runs the signature tests (the documented formula, a rotation with two `v1`, another secret, a re-encoded body, 5 minutes either way, malformed headers) and the endpoint tests with `WebApplicationFactory`: a signed event is answered `202` and handled once even when delivered twice, a forged one gets `400` and is not recorded, an unknown type is accepted, a flagged participant is removed with `?ban=true`, and an event left unhandled before a restart is handled after it. They need no purpleUMe account.

More: [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/).
