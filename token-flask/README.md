# A token endpoint in Flask

The smallest useful Flask backend for purpleUMe: it knows who the user is, decides which room they may enter and what they may send, and returns a short-lived connection token signed with the [`purpleume`](https://pypi.org/project/purpleume/) package. A test page served by Flask lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | The Flask app: `POST /api/login` (a stand-in for your sign-in), `POST /api/token`, the page and `GET /healthz` |
| [`tokens.py`](tokens.py) | The grants of each role and `mint_for(signer, user, room, rooms)`, the one function that signs a token |
| [`static/index.html`](static/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` from a CDN |
| [`test_app.py`](test_app.py) | Tests of the sign-in, the room check and the grants in the token |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Gunicorn), the Render Blueprint and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-flask
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each), then start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Use headphones, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-flask/render.yaml`. Render asks for the secret and the passcodes, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-flask`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `SESSION_COOKIE_SECURE=1` in the service's variables, and give it a public domain.

## How it works

1. **Sign-in.** `POST /api/login` stands in for Flask-Login or your identity provider: `HOST_PASSCODE` signs in as a host, `VIEWER_PASSCODE` as a viewer. The view makes an identity (`user-<random>`) once and stores it with the name and the role in Flask's signed session cookie. `login_required` reads it back on every request and answers 401 without it.
2. **The token view.** `POST /api/token` takes only the room from the JSON body, checks its name (400) and that the user may enter it (403), and calls `mint_for` in `tokens.py`. The identity and the grants come from the session, never from the request.
3. **One function that signs.** `mint_for` calls `AccessToken(api_secret).mint(room=..., identity=..., name=..., ttl=600, grants=...)`. Because it takes a user and a room rather than a request, a CLI command or a background job can issue a token the same way.
4. **Grants per role.** Hosts: `Grants(publish=True, subscribe=True, sources=["camera", "microphone", "screen"], message=False)`. Viewers: `publish=False` and `sources=[]`. Every field is written out, because anything left out is allowed.
5. **Short tokens and getToken.** A token can be used to join for 10 minutes; people already in the call stay connected. The page passes `getToken` to `Room.connect`, so the SDK posts to the same view when it reconnects, with the same identity from the session.
6. **Gunicorn.** The Docker image runs `gunicorn "app:create_app()"` with two workers. Both sign the session with the same key, derived from the API key secret.

## Before you go live

- **Your sign-in.** Replace `/api/login` and the passcodes with Flask-Login or your identity provider, and replace `may_enter` in `tokens.py` with a lookup of the user's membership in your database. Use your user id as the identity.
- **SECRET_KEY.** This example derives Flask's `SECRET_KEY` from the API key secret, so that it needs one secret. Your application has its own; rotating the API key secret then does not sign everybody out.
- **Another origin.** The page is served by Flask, so the session cookie travels without CORS. If your front end is on another origin, add Flask-CORS for that origin only, with credentials.
- **HTTPS.** Set `SESSION_COOKIE_SECURE=1` when the app is served over `https://`. Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **1080p.** If you add `max_resolution="1080p"` to `mint`, check the project's plan first: Free and Pro projects refuse it.
- **Rate limits.** Put a per-user and per-IP limit on `/api/login` and `/api/token` (Flask-Limiter, or your proxy), and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server` | Put both in `.env` (or the service's variables) and restart |
| `api_secret is not a purpleUMe API key secret` | Check that the secret is complete, starting with `pum_sk_` |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `sign in first` | The session cookie is missing or expired (8 hours), or `SESSION_COOKIE_SECURE=1` is set on a plain `http://` address |
| `you may not enter this room` | Add the room to `ROOMS` |
| `unauthorized` when joining | Check that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: sign-in, the room check, the identity and grants in the token, and `mint_for` without HTTP. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [server SDKs](https://purpleume.com/docs/server-sdks/), [rooms and tokens](https://purpleume.com/docs/concepts/), [reconnection](https://purpleume.com/docs/reconnection/).
