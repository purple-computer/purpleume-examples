# Rooms and participants from Python (operator console)

A small operator console in Python, built on FastAPI and the [`purpleume`](https://pypi.org/project/purpleume/) package. It lists the rooms that are open now, shows who is in one and what they publish, and lets an operator remove or ban a participant, mute a microphone, send an announcement, close a room, and mint a token to look into a room. One page ([`public/index.html`](public/index.html)) calls JSON routes protected by an operator passcode; the API key secret stays on the server. [`cli.py`](cli.py) makes the same calls from a terminal. The same console exists in [Go](../rest-go/) and [PHP](../rest-php/).

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The REST calls of this console cost nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=rest-python&project-name=rest-python&repository-name=rest-python&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20operator%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frest-python%23run-it)

The button copies this folder to your GitHub account and asks for two values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | The JSON routes, the passcode check with its lockout, and one SDK call behind each route |
| [`cli.py`](cli.py) | The same calls from a terminal: `rooms`, `participants`, `remove`, `mute`, `message`, `close` |
| [`public/index.html`](public/index.html) | The operator page: rooms, participants, buttons |
| [`test_app.py`](test_app.py) | Runs every route and the CLI with the real SDK client against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and choose an `ADMIN_PASSCODE` of at least 12 characters. Start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 and sign in with the passcode. To have a room to look at, join one, for example with the [quickstart](../quickstart/) in two browser windows, then press **Refresh**.
5. From a terminal in the same folder, with the virtual environment active:

   ```sh
   python cli.py rooms
   python cli.py participants quickstart
   python cli.py message quickstart "We close in five minutes"
   ```

### On Railway

Create a service from your copy of this repository and set its root directory to `rest-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **The routes.** Each route makes one SDK call; the client is created once with a 10-second timeout:

   | Route | SDK call |
   | --- | --- |
   | `GET /api/rooms` | `client.rooms.list_all()` |
   | `GET /api/rooms/{room}` | `client.rooms.get(room)` and `client.participants.list_all(room)` |
   | `DELETE /api/rooms/{room}` | `client.rooms.close(room)`: disconnects everyone |
   | `DELETE /api/rooms/{room}/participants/{identity}?ban=true` | `client.participants.remove(room, identity, ban=True)` |
   | `POST /api/rooms/{room}/participants/{identity}/mute` | `client.participants.mute(room, identity, muted=..., sources=[...])` |
   | `POST /api/rooms/{room}/messages` | `client.rooms.send_message(room, payload, topic="announcements")` |
   | `POST /api/tokens` | `AccessToken.mint()`, locally, without a network call |

2. **Blocking calls.** The routes are plain `def` functions, so FastAPI runs the blocking SDK calls in its thread pool and the event loop is not held up.
3. **Rooms are not created here.** A room exists while someone is in it: it starts when the first participant joins with a token for its name, and ends when the last one leaves or it is closed. A room that is not open answers `not_found`, which the console passes on as `404`.
4. **The passcode.** The page keeps it in `sessionStorage` and sends it as `Authorization: Bearer ...` on every call. Being a header, not a cookie, another site cannot make the browser send it. The `operator` dependency compares it in constant time and blocks an address for a minute after 10 wrong tries.
5. **Remove and ban.** Remove disconnects the participant, who could join again at once with a token they still hold. With `ban=True` the identity cannot join that room again until its current tokens expire; in our test a token minted after the ban was refused with `forbidden`. After that, only your application decides: stop minting tokens for that identity if they should stay out.
6. **Mute.** A mute from the server holds for that identity and source until the room closes, even if they publish again or rejoin. Only the server can lift it: **Unmute mic** sends `muted: false`.
7. **Announcements.** `send_message` reaches everyone in the room whose client connected with `messages: true`, without a sender (`from` is absent). It is not stored: whoever joins later does not get it.
8. **Errors.** The SDK raises `NotFoundError`, `RateLimitError` and other `APIError` subclasses with a stable `code`; one exception handler answers with the API's status and code. Bad input (an identity with spaces, an unknown source, an empty message) is refused by the SDK with `invalid_request` before any request.
9. **The CLI.** `cli.py` builds its own `Client` from the same environment variable and runs one call per command, printing `not_found` and other codes to standard error with exit code 1. Use it from cron for jobs such as closing rooms after hours.

## Before you go live

- **Real sign-in.** One shared passcode is a placeholder. Put the routes behind your company's sign-in (an identity-aware proxy, or your own session dependency), so each action is tied to a person.
- **The audit log.** Each action is written to standard output with the room, the identity and the address. Keep it in a database with who did it and why, so you can answer appeals.
- **The lockout.** It counts in memory, per instance. On Vercel each request can run in another instance, so add your platform's rate limiting, or a shared store.
- **Closing rooms.** A closed room starts again as soon as someone joins with a valid token. To keep people out, stop minting tokens for that room in your application, or ban the identities.
- **Tokens from the console.** Anyone with the passcode can mint tokens for any room. Remove the route if your operators do not need it.
- **HTTPS.** Vercel and Railway serve the console over HTTPS. Anywhere else, put it behind HTTPS, or the passcode crosses the network in clear text.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to at least 12 characters` | Put the values in `.env` or in the service's environment and restart |
| `wrong passcode` | Sign out and sign in again with `ADMIN_PASSCODE` |
| `too many wrong passcodes, wait a minute` | Wait a minute; the lockout counts per address |
| `unauthorized` | The API key secret is incomplete or the key was revoked |
| `not_found` when opening or closing a room | Nobody is in the room any more; press **Refresh** |
| No room in the list | Rooms appear only while someone is in them. Join one first |
| `rate_limited` | Too many calls in a short time for this API key; wait and try again |
| The announcement does not appear in your app | The client must connect with `messages: true` and listen for `message` events |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs every route and the CLI with the real SDK client against a stand-in for the REST API on a local port: `/healthz` without settings, the passcode on every `/api` route and the lockout, listing and getting rooms with the API key as Bearer token, `not_found` passed on as `404`, remove, remove with `ban=true`, mute, message and close with the exact REST calls, bad input refused before any call, and watch-only tokens by default. No request goes to purpleUMe.

More: [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/), [concepts](https://purpleume.com/docs/concepts/).
