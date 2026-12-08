# Catch up on missed webhook events, in Go

A Go service that reads `GET /v1/events` from where it stopped and handles every event your webhook endpoint did not, oldest first, each one once. Webhook deliveries are retried for about a day, but events that occur while an endpoint is disabled are never delivered, and a receiver that is down for longer loses them. purpleUMe keeps a project's events for 30 days; this service reads them again with the [Go server SDK](https://purpleume.com/docs/server-sdks/). It can also be the webhook receiver itself, so that the two paths share one handler and one list of the events already handled.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

Reading events is not metered: purpleUMe counts minutes while people are in rooms. See [pricing](https://purpleume.com/pricing/).

[`render.yaml`](render.yaml) deploys it to Render as a Docker web service (New > Blueprint, Blueprint path `events-catchup-go/render.yaml`); [`railway.json`](railway.json) to Railway. Both build the [`Dockerfile`](Dockerfile): a static binary on distroless, run as a user other than root. Run one instance: a second would read the same events.

| File | What it does |
| --- | --- |
| [`main.go`](main.go) | Reads the environment and the flags; catches up once (`-once`) or every `POLL_INTERVAL`, and serves `/healthz`, `/status` and the webhook route |
| [`catchup.go`](catchup.go) | Asks `GET /v1/events` from the saved position, follows `nextCursor` page by page, hands new events to the handler |
| [`store.go`](store.go) | The position and the ids already handled, saved to a JSON file |
| [`handle.go`](handle.go) | What to do with each event: put your own work here |
| [`catchup_test.go`](catchup_test.go) | Tests against a fake events API on `httptest`, and webhook deliveries signed with `SignWebhook` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The image and the settings for Render and Railway |

## Run it

You need Go 1.24 or later and a purpleUMe account with a project.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file and put the secret in it as `PURPLEUME_API_SECRET`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/events-catchup-go
   cp .env.example .env
   ```

3. Catch up once. With no `state.json` yet, it reads the last 24 hours:

   ```sh
   go run . -once
   ```

   Each event is a log line (`"msg":"event"`, with its type, room and identity), and the last line counts them: `"pages":2,"listed":312,"handled":312`.

4. Join a room of the same project and leave it, for example with the [quickstart](../quickstart/). Run `go run . -once` again: it handles `room.started`, `participant.joined`, `participant.left` (with the reason) and `room.finished`, and counts the events it had handled before as `before`. Run it a third time: `handled` is 0.
5. To run it as a service, start it without `-once`. It catches up at once and then every `POLL_INTERVAL` (1 minute), and `http://localhost:3000/status` shows where it is.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | | Required. The API key secret of the project |
| `PURPLEUME_WEBHOOK_SECRET` | | Optional. The signing secret of a webhook endpoint that points at `/webhooks/purpleume` |
| `POLL_INTERVAL` | `1m` | How often to catch up, 10 seconds or more |
| `LOOKBACK` | `10m` | How far before the newest event read the next catch-up starts |
| `STATE_FILE` | `state.json` | Where the position is kept (`/data/state.json` in the image) |
| `PORT` | `3000` | The HTTP port (8080 in the image) |

`-since 2026-12-01T00:00:00Z` reads from a time of your choice instead of the saved position, for example after restoring a backup.

## How it works

1. **Reading.** `client.Events.List(ctx, &ListEventsParams{Since: since, Cursor: cursor, Limit: 200})`, the SDK's call for `GET /v1/events`. Events come oldest first. Each page has a `nextCursor` that leads to the next page of the same list; it is empty on the last page, and then this run is done.
2. **The position.** A cursor belongs to the list that returned it, and the last page has none, so the next run does what the [webhooks docs](https://purpleume.com/docs/webhooks/) describe: it remembers the `created` time of the newest event it has read (`caughtUp` in the state file), asks again with `since` set to that time minus `LOOKBACK`, and skips the ids it has handled. `since` includes events created at that very second, and the look-back also picks up an event stored a little after its `created` time.
3. **Each event once.** `store.handleOnce` calls the handler only for an id it has not seen, and remembers the id when the handler succeeds. When the handler returns an error, the id is not remembered and the run stops there; the next run tries again. Ids older than the next start are forgotten, so the file stays small.
4. **Webhooks too.** With `PURPLEUME_WEBHOOK_SECRET` set, `POST /webhooks/purpleume` is the SDK's `WebhookHandler`: it reads the raw body, verifies the signature (400 when it does not match), and calls the same `handleOnce`, answering 204, or 500 so that purpleUMe retries. An event that came by webhook does not move `caughtUp`: an event missed before it must still be read. Deliveries can repeat and come out of order; the list of ids handles both.
5. **Saving.** After each run, the state is written to a temporary file and renamed over `state.json`, so a crash leaves the old file whole. A run that fails part-way saves what it handled.
6. **Stopping.** On SIGTERM the HTTP server finishes the requests in progress and the state is saved.

`GET /status` shows counts and times only: the position, the number of ids remembered, and the last run (`since`, `pages`, `listed`, `handled`). It shows no room names or identities.

## Before you go live

- **Keep the position with your data.** Here the position is a file and the handler only logs. In your service, write the handled ids and `caughtUp` to the database your handler writes to, in the same transaction. Otherwise a crash between the two writes repeats events, which the ids absorb, or skips them, which nothing recovers.
- **A disk or a database.** On Render or Railway the container's files go with each deploy: the service then starts again from the last 24 hours, and handles those events again. Mount a disk at `/data`, or move the state to your database.
- **One instance.** Two would read the same events and handle each twice unless the list of ids is shared. Use one instance, or a lock in your database.
- **How late is late.** A catch-up runs every `POLL_INTERVAL`, so an event that only reaches you this way is up to that much late. For things that must happen within a second, such as removing someone after a moderation flag, receive webhooks and keep this as the second path.
- **Older than 30 days.** Events are kept for 30 days. A service that is stopped for longer cannot recover what happened before that.
- **Personal data.** Events carry identities, names and token metadata. Decide how long your logs and your database keep them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` | Add it to `.env`, or to the environment of the service |
| `PURPLEUME_API_SECRET is not an API key secret` | Copy the whole secret, `pum_sk_` included |
| `catch-up failed` with `unauthorized` | The key was revoked, or belongs to another project |
| `handled` is 0 every time | Nothing happened in the project since the last run; join a room of the same project |
| The same events are handled after each deploy | The state file was lost: see "A disk or a database" |
| The webhook route answers 400 | The signing secret does not match the endpoint, or something between purpleUMe and the service changed the body |
| The webhook route answers 404 | `PURPLEUME_WEBHOOK_SECRET` is not set |

## Test

```sh
go test ./...
```

runs the tests against a fake events API that pages two events at a time: the first run (the last 24 hours, following the cursor), the next run from the saved position with nothing handled twice, an event missed before one that came by webhook, a handler that fails and is tried again, and the webhook route with signed, repeated and wrongly signed deliveries.

More: [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
