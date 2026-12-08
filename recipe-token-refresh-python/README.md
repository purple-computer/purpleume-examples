# Short-lived tokens with refresh, from Python

A FastAPI token route for signed-in users, with tokens that last a few minutes, and a page that fetches the next token before the current one expires. `POST /api/token` in [`app.py`](app.py) checks the session and the room, and mints with `AccessToken(api_secret).mint(room=..., identity=..., ttl=300, grants=...)` of the [`purpleume`](https://pypi.org/project/purpleume/) package, locally, without a request to purpleUMe. The page hands the fresh token to the SDK through `getToken`, so a reconnect after the first token has expired does not wait for your server, and when the session ends the next refresh is refused and the page leaves the room.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Minting tokens costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-token-refresh-python&project-name=recipe-token-refresh-python&repository-name=recipe-token-refresh-python&env=PURPLEUME_API_SECRET,ROOM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20sign-in%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Frecipe-token-refresh-python%23run-it)

The button copies this folder to your GitHub account and asks for two values; Vercel finds the FastAPI `app` in `app.py`, installs `requirements.txt` and serves `public/` as static files. [`railway.json`](railway.json) and the [`Dockerfile`](Dockerfile) deploy it to Railway, or to any host that runs containers.

| File | What it does |
| --- | --- |
| [`app.py`](app.py) | `POST /api/token`, the `current_user` dependency, a mock sign-in with a signed cookie (`/api/sign-in`, `/api/sign-out`, `/api/me`), `GET /healthz` |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The page: sign in, join, the refresh timer, `getToken`, leaving when a refresh is refused |
| [`test_app.py`](test_app.py) | Tests of the session, the room check, the ttl, refreshes and signing out |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container and the Railway settings |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-token-refresh-python
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `ROOM_PASSCODE` of at least 12 characters. To watch refreshes without waiting, set `TOKEN_TTL_SECONDS=60`. Start the server:

   ```sh
   python app.py
   ```

4. Open http://localhost:3000 in two windows of different browsers (or one private window), so each has its own cookie. Sign in with different names, the same room and the passcode, and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.
5. Watch the line under the buttons: the token's expiry moves forward each time three quarters of its lifetime have passed, and the call carries on. Click **Sign out** in one window: at its next refresh the token is refused and that window leaves the room.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-token-refresh-python`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET` and `ROOM_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **Who is asking.** The `current_user` dependency reads the session cookie and answers 401 without one. Here the cookie comes from a mock sign-in: an HMAC-signed value with the identity, the name, the room and an expiry, `HttpOnly` and `SameSite=Strict`. Replace it with your own session.
2. **Which room.** `POST /api/token` takes the room in a Pydantic model and answers 403 unless it is the user's room. In your application, look the membership and the role up in your database, and choose the grants from the role (`publish=False` for viewers).
3. **The token.** `AccessToken.mint(room=..., identity=..., name=..., ttl=..., grants=...)` signs locally with a key derived from the API key secret, so the route makes no network call and an `async def` route would not wait on one either. The identity is the user's, the same on every call, so a refreshed token is for the same participant. The response has the token and its `ttl` with `Cache-Control: no-store`. `ttl` is 300 seconds, or `TOKEN_TTL_SECONDS` (60 to 86400).
4. **Refreshing ahead.** After joining, the page sets a timer for three quarters of the ttl and asks `/api/token` again, with the cookie. It keeps the newest token, and sets the next timer. If your server cannot be reached, it tries again in 10 seconds while the current token still works.
5. **`getToken`.** `Room.connect(token, { getToken })` is the Web SDK's way to take a new token: it calls `getToken` when it has to reconnect after the token it joined with has expired, and after a server restart. The page's `getToken` returns the token fetched ahead of time, or fetches one if that is close to expiring. A token for another room or identity would end the call, which is why the identity never changes.
6. **When access ends.** An expired token does not disconnect someone who is already in the room; it only stops a new join or reconnect. So when a refresh answers 401 or 403 (signed out, session expired, no longer a member), the page leaves the room itself. Access ends within one ttl.

## Before you go live

- **Your sign-in.** Replace the passcode and the cookie with your own session, and the room check with your membership table.
- **Removing someone at once.** Waiting for the next refresh can take up to one ttl, and a page that does not run this code keeps its connection. When you revoke access, also remove the participant from the room with `participants.remove` of the REST API; see [recipe-kick-participant-python](../recipe-kick-participant-python/).
- **The ttl.** Shorter tokens end access sooner after a revocation and give your token route more requests. A few minutes suits most apps; 60 seconds is the minimum.
- **Rate limits.** Put the token route behind a per-user and per-IP limit, as every refresh comes back to it.
- **Cookies on your domain.** Serve the page and the API from the same site, so the `SameSite=Strict` cookie goes with each refresh. The cookie is marked `Secure` behind `https`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ROOM_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the passcode from `ROOM_PASSCODE` |
| The second window shows the first one's name | Both windows share one cookie. Use another browser or a private window |
| `Your access ended, so you left the room.` | The session ended or you signed out; sign in again |
| `TOKEN_TTL_SECONDS must be ...` | Use a number of seconds from 60 to 86400, or remove it |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: no session or a forged one gets 401, the sign-in needs the passcode and sets an `HttpOnly`, `SameSite=Strict` cookie, the token has the member's room, identity and ttl, a refresh keeps room and identity, another room gets 403, signing out, an expired session and a changed passcode stop refreshes, and the ttl setting is checked. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/), [reconnection](https://purpleume.com/docs/reconnection/).
