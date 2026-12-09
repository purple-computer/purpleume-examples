# Rooms and participants from Ruby (Sinatra, operator console)

A small operator console in Ruby, built on Sinatra and the purpleUMe REST API. There is no purpleUMe SDK for Ruby, so [`lib/purpleume_api.rb`](lib/purpleume_api.rb) makes the calls with `Net::HTTP`, one method per endpoint. The console lists the rooms that are open now, shows who is in one and what they publish, and lets an operator remove or ban a participant, mute a microphone, send an announcement, close a room, mint a token with `POST /v1/tokens` to look into a room, and read the events of the last hour from `GET /v1/events`. One page ([`public/index.html`](public/index.html)) calls JSON routes protected by an operator passcode; the API key secret stays on the server. [`cli.rb`](cli.rb) makes the same calls from a terminal. The same console exists in [Python](../rest-python/), [Go](../rest-go/) and [PHP](../rest-php/).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The REST calls of this console cost nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`lib/purpleume_api.rb`](lib/purpleume_api.rb) | The REST client: `Net::HTTP` with the API key as bearer token, the lists' `nextCursor`, the API's error codes |
| [`app.rb`](app.rb) | The JSON routes, the passcode check with its lockout, and one client call behind each route |
| [`cli.rb`](cli.rb) | The same calls from a terminal: `rooms`, `participants`, `mute`, `unmute`, `remove`, `message`, `close`, `events` |
| [`public/index.html`](public/index.html) | The operator page: rooms, participants, buttons, the token form, the events |
| [`config.ru`](config.ru) | The settings from the environment; Puma starts it |
| [`test/`](test/) | Minitest: the client, every route and the CLI against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container (Puma), the Render Blueprint, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with Bundler and a purpleUMe account. Puma compiles a C extension, so a C compiler must be installed.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-ruby
   bundle install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and choose an `ADMIN_PASSCODE` of at least 12 characters. Start the server:

   ```sh
   set -a; . ./.env; set +a
   bundle exec puma --port 3000 config.ru
   ```

4. Open http://localhost:3000 and sign in with the passcode. To have a room to look at, join one, for example with the [quickstart](../quickstart/) or [token-ruby](../token-ruby/) in two browser windows, then press **Refresh**.
5. From a terminal in the same folder, with the same environment:

   ```sh
   bundle exec ruby cli.rb rooms
   bundle exec ruby cli.rb participants lobby
   bundle exec ruby cli.rb message lobby "We close in five minutes"
   bundle exec ruby cli.rb events 60
   ```

### On Render or Railway

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `rest-ruby/render.yaml`; Render asks for the two values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. On Railway, create a service from your copy of this repository with the root directory `rest-ruby`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The routes.** Each route makes one client call (two for a room), and each client call is one REST request, or one per page for the lists:

   | Route | REST call |
   | --- | --- |
   | `GET /api/rooms` | `GET /v1/rooms`, every page |
   | `GET /api/rooms/:room` | `GET /v1/rooms/{room}` and `GET /v1/rooms/{room}/participants`, every page |
   | `DELETE /api/rooms/:room` | `DELETE /v1/rooms/{room}`: disconnects everyone |
   | `DELETE /api/rooms/:room/participants/:identity?ban=true` | `DELETE /v1/rooms/{room}/participants/{identity}?ban=true` |
   | `POST /api/rooms/:room/participants/:identity/mute` | `POST /v1/rooms/{room}/participants/{identity}/mute` with `muted` and `sources` |
   | `POST /api/rooms/:room/messages` | `POST /v1/rooms/{room}/messages` with `payload` and `topic: "announcements"` |
   | `POST /api/tokens` | `POST /v1/tokens` with `room`, `identity`, `ttl: 600` and the grants |
   | `GET /api/events?minutes=60` | `GET /v1/events?since=...`, up to 1000 events; the page shows the newest 50 |

2. **The client.** `PurpleumeApi` sends `Authorization: Bearer <secret>` with 5 and 10 second timeouts, follows `nextCursor` until it is `null`, and turns an error answer into `PurpleumeApi::Error` with the API's status and stable `code` (`not_found`, `rate_limited`, ...). Room names, identities, sources and message sizes are checked before any request, so bad input never reaches the API.
3. **Rooms are not created here.** A room exists while someone is in it: it starts when the first participant joins with a token for its name, and ends when the last one leaves or it is closed. A room that is not open answers `not_found`, which the console passes on as `404`.
4. **The passcode.** The page keeps it in `sessionStorage` and sends it as `Authorization: Bearer ...` on every call. Being a header, not a cookie, another site cannot make the browser send it. A `before "/api/*"` filter compares it in constant time and blocks an address for a minute after 10 wrong tries.
5. **Remove and ban.** Remove disconnects the participant (their page shows `kicked`), who could join again at once with a token they still hold. With `ban=true` the identity cannot join that room again until its current tokens expire. After that, only your application decides: stop minting tokens for that identity if they should stay out.
6. **Mute.** A mute from the server holds for that identity and source until the room closes, even if they publish again or rejoin, and the participant list shows the track as `muted`. Only the server can lift it: **Unmute mic** sends `muted: false`.
7. **Announcements.** The message reaches everyone in the room whose client connected with `messages: true`, without a sender. It is not stored: whoever joins later does not get it.
8. **Tokens.** `POST /api/tokens` asks `POST /v1/tokens` for a token that can watch and listen (`publish: false`, `sources: []`), or, with `publish`, send camera and microphone. It returns the token and its `expiresAt`. To sign tokens in your own process instead, see [token-ruby](../token-ruby/).
9. **Events.** `GET /v1/events` lists the project's events of the last 30 days, oldest first, whether or not a webhook received them. The console reads the last hour and shows the newest first: who joined, who left and why (`left`, `kicked`, `banned`, `room_closed`, ...), and the tracks.
10. **The CLI.** `cli.rb` builds its own client from the same environment variable and runs one call per command, printing `not_found` and other codes to standard error with exit code 1. Use it from cron for jobs such as closing rooms after hours.

## Before you go live

- **Real sign-in.** One shared passcode is a placeholder. Put the routes behind your company's sign-in (an identity-aware proxy, or your own Rack middleware), so each action is tied to a person.
- **The audit log.** Each action is written to standard output with the room, the identity and the address. Keep it in a database with who did it and why, so you can answer appeals.
- **The lockout.** It counts in memory, per process. With several instances, add your platform's rate limiting or a shared store (`rack-attack` with Redis).
- **Closing rooms.** A closed room starts again as soon as someone joins with a valid token. To keep people out, stop minting tokens for that room in your application, or ban the identities.
- **Tokens from the console.** Anyone with the passcode can mint tokens for any room. Remove the route if your operators do not need it.
- **Rate limits.** The API answers `429` with `Retry-After` when a key sends too many requests. A console clicked by people stays far below it; a script that loops over many rooms should wait and retry.
- **HTTPS.** Render and Railway serve the console over HTTPS. Anywhere else, put it behind HTTPS, or the passcode crosses the network in clear text.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to at least 12 characters` | Put the values in `.env` or in the service's environment and restart |
| `wrong passcode` | Sign out and sign in again with `ADMIN_PASSCODE` |
| `too many wrong passcodes, wait a minute` | Wait a minute; the lockout counts per address |
| `unauthorized` | The API key secret is incomplete or the key was revoked |
| `unreachable: could not reach api.purpleume.com` | The server has no outbound HTTPS, or a proxy blocks it |
| `not_found` when opening or closing a room | Nobody is in the room any more; press **Refresh** |
| No room in the list | Rooms appear only while someone is in them. Join one first |
| `rate_limited` | Too many calls in a short time for this API key; wait and try again |
| The announcement does not appear in your app | The client must connect with `messages: true` and listen for `message` events |

## Test

```sh
bundle exec rake test
```

runs the client, every route and the CLI against a stand-in for the REST API: the API key as bearer token, the lists following `nextCursor`, remove, remove with `ban=true`, mute, unmute, message, close and token with the exact REST calls, `GET /v1/events` with `since`, `not_found` passed on as `404`, bad input refused before any call, the passcode on every `/api` route and the lockout, watch-only tokens by default, the newest events first, and the CLI's output and exit codes. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs the same tests with the locked gems and, where Docker is available, builds the image and checks `/healthz`.

More: [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/), [messages](https://purpleume.com/docs/messages/), [webhooks and events](https://purpleume.com/docs/webhooks/).
