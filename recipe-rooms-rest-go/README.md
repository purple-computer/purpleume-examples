# Schedule, list and close rooms, from Go

A small Go service, built on the [Go server SDK](https://github.com/purple-computer/purpleume-go-sdk) and `net/http`, that gives your app control over rooms. A purpleUMe room is never created through the API: it starts when the first person joins with a token for its name and ends when the last one leaves. So here "creating" a room means putting its name on your own schedule with a start and an end. The token route mints tokens only for scheduled names inside their window, the admin page lists the sessions next to the rooms that are live (`client.Rooms.ListAll`), and `client.Rooms.Close` ends a room, from the **Close** button or from a sweeper when the session's end time has passed.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Listing and closing rooms costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`server.go`](server.go) | The schedule, `closeRoom` and the sweeper (the recipe), the list joined with the live rooms, the token route, the passcode checks |
| [`main.go`](main.go) | Reads the settings, creates the SDK client and the token minter, starts the sweeper and the server |
| [`index.html`](index.html) | The admin page, built into the binary: schedule a session, see its state and people, **Close** |
| [`join.html`](join.html) | The join page, built into the binary: a call with `@purpleume/rtc` that says when the session ended |
| [`server_test.go`](server_test.go) | Runs every route and the sweeper against a stand-in for the REST API, with a fake clock |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | A static binary on distroless, and the settings for Render and Railway |

## Run it

You need Go 1.24 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file. Put the secret in it as `PURPLEUME_API_SECRET`, and choose an `ADMIN_PASSCODE` and a `ROOM_PASSCODE` of at least 12 characters each:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-rooms-rest-go
   cp .env.example .env
   go run .
   ```

3. Open http://localhost:8080 and sign in with the admin passcode. Schedule a session named `maths-101` that starts in 0 minutes and lasts 5.
4. Open http://localhost:8080/join?room=maths-101 in two windows and join with different names and the room passcode. Use headphones or mute the speakers, or the two windows will feed back. On the admin page, the session turns `live` with 2 people.
5. Click **Close**: both windows say the session ended, and joining again is refused. Schedule another session of 1 minute and join it: about half a minute after its end, the sweeper closes it by itself.

## How it works

1. **The schedule.** `POST /api/sessions` checks the name against this app's rule (lowercase letters, digits and dashes) and the times (end after start, at most 12 hours, not over), and stores the session in memory. Nothing is sent to purpleUMe: the room starts when the first person joins.
2. **Tokens only for scheduled rooms.** `POST /api/token` checks `ROOM_PASSCODE`, then the schedule: the room must be on it, not closed, and between 5 minutes before its start and its end. The token, signed locally by `TokenMinter.Mint`, lasts 10 minutes or until the end of the session, whichever comes first. Room names typed by users that are not on the schedule go nowhere.
3. **The list.** `GET /api/sessions` calls `client.Rooms.ListAll`, which lists only rooms with someone in them, and joins it with the schedule: each session is `scheduled`, `open`, `live` (with its participant count) or `ended`. Live rooms that are not on the schedule are listed apart, for example rooms started by another app of the same project.
4. **Closing.** `closeRoom` calls `client.Rooms.Close` (`DELETE /v1/rooms/{room}`), which disconnects everyone; their SDK reports `disconnected` with the reason `room_closed`. Joining again with a valid token would start the room anew, so the session is also marked closed and the token route stops minting for it. A room nobody is in answers `not_found`, passed on as 404.
5. **The sweeper.** A goroutine runs `closeEnded` every 30 seconds: each session past its end time that is not closed yet is closed, so a tab left open does not keep a room live into the next slot. `not_found` there means nobody was in it, and the session is marked closed all the same.
6. **The passcodes.** The admin page keeps the passcode in `sessionStorage` and sends it as `Authorization: Bearer ...`; the join page sends the room passcode in the body. Both are compared in constant time, and an address is blocked for a minute after 10 wrong tries. Every call to purpleUMe has a 10-second `context.WithTimeout`.

## Deploy it

The [`Dockerfile`](Dockerfile) builds a static binary with `CGO_ENABLED=0` and runs it on `gcr.io/distroless/static-debian12:nonroot` on `$PORT` (8080 by default). `GET /healthz` answers 200; without the variables every other route says which one is missing.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `recipe-rooms-rest-go/render.yaml`. It asks for `PURPLEUME_API_SECRET`, `ADMIN_PASSCODE` and `ROOM_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `recipe-rooms-rest-go`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set the three variables and give the service a public domain.

Run one instance: the schedule and the sweeper live in its memory.

## Before you go live

- **Your database.** The schedule is in memory and is lost on restart. Keep sessions in a table with the room name, start, end, who scheduled it and when it was closed, and run the sweeper as one job (a cron entry or a leader instance), not in every replica.
- **Real sign-in.** The two passcodes are placeholders. Put the admin routes behind your staff login, and in the token route take the identity from your user id and check the user is booked for that session.
- **Room starts and ends from webhooks.** For exact times, receive `room.started` and `room.finished` [webhooks](https://purpleume.com/docs/webhooks/) (verify the signature on the raw body, skip repeated event ids) and update the session row there; the list then needs fewer REST calls.
- **A warning before the end.** Closing is abrupt. Send a notice a few minutes before with `client.Rooms.SendMessage` to clients that connect with `messages: true`.
- **HTTPS.** Render and Railway serve the pages over HTTPS. Anywhere else, put the service behind HTTPS: browsers allow the camera only on `https://` pages and on `localhost`, and the passcodes would cross the network in clear text.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE and ROOM_PASSCODE to at least 12 characters` | Put the values in `.env` or in the service's environment and restart |
| `wrong passcode` | Use `ADMIN_PASSCODE` on the admin page and `ROOM_PASSCODE` on the join page |
| `too many wrong passcodes, wait a minute` | Wait a minute; the lockout counts per address |
| `that session is not open now` | The room is not on the schedule, opens later (5 minutes before its start), has ended, or was closed |
| `that room name is already scheduled` | A session with that name has not ended yet; choose another name |
| `not_found` when closing | Nobody is in the room any more |
| The session stays `open` while people are in a call | They joined another room name, or with a token of another project |
| `unauthorized` | The API key secret is incomplete or the key was revoked |

## Test

```sh
go vet ./...
go test ./...
```

runs every route against a stand-in for the REST API and a fake clock: `/healthz` and the pages without a passcode, the passcodes and the lockout, the name and time checks with no call to purpleUMe, the list joined with the live rooms and the API key as Bearer token, tokens only for an open scheduled room and never past its end, close with `DELETE /v1/rooms/...` stopping new tokens, `not_found` passed on as 404, and the sweeper closing each ended session once. They need no purpleUMe account.

More: [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [concepts](https://purpleume.com/docs/concepts/), [webhooks](https://purpleume.com/docs/webhooks/).
