# Rooms and participants from Go (operator console)

A small operator console in Go, built on the [Go server SDK](https://github.com/purple-computer/purpleume-go-sdk) and `net/http`. It lists the rooms that are open now, shows who is in one and what they publish, and lets an operator remove or ban a participant, mute a microphone, send an announcement, close a room, and mint a token to look into a room. One page (`index.html`) calls JSON routes protected by an operator passcode; the API key secret stays on the server.

| File | What it does |
| --- | --- |
| [`server.go`](server.go) | The JSON routes, the passcode check with its lockout, and one SDK call behind each route |
| [`main.go`](main.go) | Reads the settings, creates the SDK client and the token minter, and starts the server |
| [`index.html`](index.html) | The operator page, built into the binary: rooms, participants, buttons |
| [`server_test.go`](server_test.go) | Runs every route against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | A static binary on distroless, and the settings for Render and Railway |

## Run it

You need Go 1.24 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file. Put the secret in it as `PURPLEUME_API_SECRET`, and choose a passcode of at least 12 characters as `ADMIN_PASSCODE`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-go
   cp .env.example .env
   go run .
   ```

3. Open http://localhost:8080 and sign in with the passcode. To have a room to look at, join one, for example with the [quickstart](../quickstart/) in two browser windows, then press Refresh.

## How it works

1. **The routes.** Each route makes one SDK call with a 10-second `context.WithTimeout`:

   | Route | SDK call |
   | --- | --- |
   | `GET /api/rooms` | `client.Rooms.ListAll` |
   | `GET /api/rooms/{room}` | `client.Rooms.Get` and `client.Participants.ListAll` |
   | `DELETE /api/rooms/{room}` | `client.Rooms.Close`: disconnects everyone |
   | `DELETE /api/rooms/{room}/participants/{identity}?ban=true` | `client.Participants.Remove` with `Ban` |
   | `POST /api/rooms/{room}/participants/{identity}/mute` | `client.Participants.Mute` |
   | `POST /api/rooms/{room}/messages` | `client.Rooms.SendMessage` on the topic `announcements` |
   | `POST /api/tokens` | `TokenMinter.Mint`, locally, without a network call |

2. **Rooms are not created here.** A room exists while someone is in it: it starts when the first participant joins with a token for its name, and ends when the last one leaves or it is closed. A room that is not open answers `not_found`, which the console passes on as `404`.
3. **The passcode.** The page keeps it in `sessionStorage` and sends it as `Authorization: Bearer ...` on every call. Being a header, not a cookie, another site cannot make the browser send it. The server compares it in constant time and blocks an address for a minute after 10 wrong tries.
4. **Remove and ban.** `Remove` disconnects the participant, who could join again at once with a token they still hold. With `Ban` the identity cannot join that room again until its current tokens expire. After that, only your application decides: stop minting tokens for that identity if they should stay out.
5. **Mute.** A mute from the server holds for that identity and source until the room closes, even if they publish again or rejoin. Only the server can lift it: the Unmute button sends `muted: false`.
6. **Announcements.** `SendMessage` reaches everyone in the room whose client connected with `messages: true`, without a sender (`from` is absent). It is not stored: whoever joins later does not get it.
7. **Tokens.** `POST /api/tokens` mints a 10-minute token for the room and identity given. By default it can only watch and listen (`Publish: false`); with `publish: true` it may also send camera and microphone, for testing a room.
8. **Errors.** The SDK returns `*purpleume.APIError` with a stable `Code`; `writeError` answers with its HTTP status and code, so the page can show `not_found` or `rate_limited` as they are.

## Deploy it

The [`Dockerfile`](Dockerfile) builds a static binary with `CGO_ENABLED=0` and runs it on `gcr.io/distroless/static-debian12:nonroot` on `$PORT` (8080 by default). `GET /healthz` answers 200; without the two variables every other route says which one is missing.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `rest-go/render.yaml`. It asks for `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `rest-go`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set the two variables and give the service a public domain.

## Before you go live

- **Real sign-in.** One shared passcode is a placeholder. Put the routes behind your company's sign-in (an identity-aware proxy, or your own session middleware), so each action is tied to a person.
- **The audit log.** Each action is written to standard output with the room, the identity and the address. Keep it in a database with who did it and why, so you can answer appeals.
- **The lockout.** It counts in memory, per instance. With several instances or behind your own proxy, use a shared store and make sure clients cannot set `X-Forwarded-For` themselves.
- **Closing rooms.** A closed room starts again as soon as someone joins with a valid token. To keep people out, stop minting tokens for that room in your application, or ban the identities.
- **Tokens from the console.** Anyone with the passcode can mint tokens for any room. Remove the route if your operators do not need it.
- **HTTPS.** Render and Railway serve the console over HTTPS. Anywhere else, put it behind HTTPS, or the passcode crosses the network in clear text.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to at least 12 characters` | Put the values in `.env` or in the service's environment and restart |
| `wrong passcode` | Sign out and sign in again with `ADMIN_PASSCODE` |
| `too many wrong passcodes, wait a minute` | Wait a minute; the lockout counts per address |
| `unauthorized` | The API key secret is incomplete or the key was revoked |
| `not_found` when opening or closing a room | Nobody is in the room any more; press Refresh |
| No room in the list | Rooms appear only while someone is in them. Join one first |
| `rate_limited` | Too many calls in a short time for this API key; wait and try again |
| The announcement does not appear in your app | The client must connect with `messages: true` and listen for `message` events |

## Test

```sh
go vet ./...
go test ./...
```

runs every route against a stand-in for the REST API: the passcode on every `/api` route and the lockout, listing and getting rooms with the API key as Bearer token, `not_found` passed on as `404`, close, remove, remove with `ban=true`, mute and message with the exact REST calls, bad input refused before any call, watch-only tokens by default, and `/healthz` without settings. They need no purpleUMe account.

More: [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/), [concepts](https://purpleume.com/docs/concepts/).
