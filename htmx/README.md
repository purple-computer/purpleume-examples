# A video call with htmx and server-rendered pages

The lobby, the room list and the roster are HTML that a Flask server renders and htmx swaps into the page. Only the call itself is client-side code: one short script, [`static/call.js`](static/call.js), takes the token out of the fragment htmx just inserted and joins the purpleUMe room with the browser SDK.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Listing rooms and participants costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | The Flask app: the page, `POST /join` (the call fragment with a token), `POST /token`, the `/rooms` and `/roster` fragments, `POST /leave` and `GET /healthz` |
| [`templates/`](templates/) | The page and its fragments: `_lobby.html`, `_call.html`, `_rooms.html`, `_roster.html` |
| [`static/call.js`](static/call.js) | The only script: joins on `htmx:load`, leaves on `htmx:beforeSwap`, mute and camera buttons |
| [`test_app.py`](test_app.py) | Tests of the passcode and room checks, the token in the fragment, the session, the fragments and the cache |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn), the Render Blueprint and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/htmx
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `ROOM_PASSCODE` of 12 characters or more, then start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Type a name and the passcode in each, pick the same room and click **Join**. Use headphones, or the two windows will feed back. Within five seconds the room list shows two people and the roster under the videos shows both names.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `htmx/render.yaml`. Render asks for the secret and the passcode, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `htmx`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `ROOM_PASSCODE`, `ROOMS` and `SESSION_COOKIE_SECURE=1` in the service's variables, and give it a public domain.

## How it works

1. **The lobby is a form.** `<form hx-post="/join" hx-target="#stage">` sends the name, the room and the passcode. On a mistake the server answers `422` with the same form and the error, and a `<meta name="htmx-config">` tells htmx to swap `422` too, so the page needs no error handling of its own.
2. **The call fragment carries the token.** When the passcode and the room check out, `/join` makes an identity (`user-<random>`), keeps it with the name and the room in Flask's signed session cookie, signs a token with `AccessToken(api_secret).mint(room=..., identity=..., name=..., ttl=600, grants=...)` and answers `_call.html`: a `div id="call"` with the token in `data-token`, an empty video grid and the roster.
3. **One script joins.** `htmx.onLoad` runs for every element htmx inserts. `call.js` acts only on `#call[data-token]`: it removes the attribute, calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and puts each subscribed video into a tile. When the SDK reconnects, `getToken` posts to `/token`, which signs a new token for the room and identity in the session; the request body is ignored.
4. **Fragments instead of client state.** The room list (`hx-trigger="load, every 5s"`) and the roster (`every 5s`) are rendered by the server from the REST API: `rooms.list_all()` for the number of people in each room of `ROOMS`, `participants.list_all(room)` for the names and muted tracks. Both are cached for a few seconds, so many open pages make few REST calls. The roster swaps only its own `<ul>`, never the video grid.
5. **Leaving.** **Leave** is `hx-post="/leave"`. Before htmx swaps the lobby into `#stage`, `call.js` disconnects on `htmx:beforeSwap`; `/leave` drops the room from the session, so `/token` refuses afterwards. If the call ends another way (removed, room closed), `call.js` asks for the same lobby fragment with `htmx.ajax` and shows the reason.
6. **Grants.** `Grants(publish=True, subscribe=True, sources=["camera", "microphone"], message=False)`, written out in full, because anything left out is allowed.

## Before you go live

- **Your sign-in.** Replace the passcode with your sign-in (Flask-Login or your identity provider), decide in `/join` whether this user may enter this room, and use your user id as the identity.
- **SECRET_KEY.** This example derives Flask's `SECRET_KEY` from the API key secret, so that it needs one secret. Your application has its own.
- **Rate limits.** Put a per-IP limit on `/join` (Flask-Limiter, or your proxy) so that the passcode cannot be guessed, and set a spending limit in the dashboard.
- **Polling.** The page polls every 5 seconds while it is open. With many viewers, raise the interval or the cache time; the REST API has rate limits of its own.
- **hx-boost.** If you turn on `hx-boost`, links swap the body instead of loading a page. `call.js` disconnects on any swap of `#stage` and on `pagehide`; add the body to that check if boosted links replace it.
- **HTTPS.** Set `SESSION_COOKIE_SECURE=1` when the app is served over `https://`. Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, ROOM_PASSCODE and ROOMS on the server` | Put them in `.env` (or the service's variables) and restart. The passcode needs 12 characters or more |
| `Wrong passcode` | Type `ROOM_PASSCODE` exactly |
| The room list shows `?` | The server could not reach the REST API. Check the secret and the server's log |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| Clicking **Join** does nothing, and the console says `Failed to find a valid digest in the 'integrity' attribute` | The CDN file and the hash do not match. Copy the URLs and the hashes from this folder again |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret and a stand-in for the REST client: the passcode, room and name checks, the identity and grants in the token, `/token` from the session only, escaping in the fragments, the roster and the room list, and the cache. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
