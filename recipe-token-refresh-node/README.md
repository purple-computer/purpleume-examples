# Recipe: short-lived tokens, fetched again before they expire (Node.js)

Short connection tokens limit what a leaked token can do, but a call lasts longer than they do. This recipe shows the flow with the Web SDK: one Node.js endpoint checks the session and mints a token with a short ttl on every call, and the page fetches the next token before the current one expires, so that `getToken` always has a valid one at hand when the SDK reconnects.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-token-refresh-node&project-name=recipe-token-refresh-node&repository-name=recipe-token-refresh-node&env=PURPLEUME_API_SECRET,ROOM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20characters%20or%20more&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for the API key secret and a passcode. On Vercel, `public/index.html` is served as a static file and `api/login.js` and `api/token.js` run as functions.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page. The recipe is the block between `---- The recipe` and `---- end of the recipe`: `fetchToken`, `scheduleRefresh` and `getToken` |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the session and the room, mints a token with `TOKEN_TTL`, returns it with `expiresAt` |
| [`api/login.js`](api/login.js) | `POST /api/login`: a stand-in for your sign-in that sets a session cookie with a fixed identity |
| [`lib/auth.js`](lib/auth.js) | Settings, the signed session cookie and one `AccessToken` per API key |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same functions |
| [`test/token.test.mjs`](test/token.test.mjs) | Tests of the session check, the ttl and the identity across refreshes |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-token-refresh-node
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `ROOM_PASSCODE` of 12 characters or more. Set `TOKEN_TTL=60` to see refreshes every 45 seconds. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, sign in with the passcode in both and click **Join**. Under the buttons, "Token N valid until ..." counts up as the page fetches new tokens; the server logs each `mint`. The call keeps running past the first token's expiry.

### On Railway

Create a service from this repository with the root directory `recipe-token-refresh-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `ROOM_PASSCODE` in the service's variables, and give it a public domain.

## How it works

1. **One endpoint for everything.** `POST /api/token` serves the first join, every refresh and every `getToken` call. It reads the session cookie (401 without one), checks the room against `ROOMS` (403), and calls `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl, grants })`. It answers `{ token, ttl, expiresAt }` with `Cache-Control: no-store`.
2. **Mint every time.** Signing is local and takes no network call, so the endpoint never caches tokens. The `AccessToken` is made once per API key, outside the handler, so a warm Vercel function reuses it.
3. **The same identity.** The identity is made at sign-in and kept in the session. The SDK refuses a token from `getToken` for another room or identity (`invalid_token`), so every refreshed token names the same participant.
4. **Fetch ahead.** After each token, the page sets a timer at three quarters of its lifetime (45 s of a 60 s token, 225 s of the default 300 s) and fetches the next one. A failed fetch is tried again in 10 seconds.
5. **getToken.** `Room.connect(token, { getToken })`. The SDK calls `getToken` when it reconnects after the token it joined with has expired, and after a server restart. The page's `getToken` returns the token in hand if it has 10 seconds or more left, and fetches one otherwise.
6. **A token does not end a call.** The server checks a token when someone joins. Once connected, a participant stays after the token's `exp`; only a reconnect needs a valid one. That is why a short ttl is cheap, and why taking someone out needs the REST API (below).
7. **Access ends at the next refresh.** If a refresh answers 401 or 403 (the session ended, or you took the user out of the room in your database), the page leaves the room.

## Before you go live

- **Your sign-in.** Replace `api/login.js` and the passcode with your authentication, and the `ROOMS` check in `api/token.js` with a lookup of the user's membership. Use your user id as the identity.
- **Revoking access at once.** The page leaving on a 401 or 403 is a courtesy of your own client; a modified client can ignore it. To take someone out immediately, call the REST API's participant remove (`DELETE /v1/rooms/{room}/participants/{identity}`, `participants.remove` in `@purpleume/server`), with `ban` to refuse their tokens for the rest of the room.
- **The ttl.** 60 to 86400 seconds. A few minutes is a common choice: short enough that a leaked token is soon useless, long enough that the endpoint is not called often. The server logs each mint, so you can see the rate.
- **Sessions.** The session cookie is signed with a key derived from the API key secret, so rotating the secret signs everybody out. With your own sessions this goes away.
- **Rate limits.** Put a per-user and per-IP limit on `/api/token` and `/api/login`, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and ROOM_PASSCODE (12 characters or more) on the server` | Put both in `.env` (or the project's environment variables) and restart |
| `TOKEN_TTL must be 60 to 86400 seconds` | Change `TOKEN_TTL` |
| `wrong passcode` | Type `ROOM_PASSCODE` exactly |
| `Access ended: sign in first` | The session ended (8 hours); sign in again |
| `Left the room: unauthorized` after a reconnect | `getToken` had no valid token and could not fetch one, or returned one for another identity |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
npm test
```

runs the tests of the two functions with a made-up secret: the session check, the room check, the ttl and `expiresAt`, and the same identity in every refreshed token. No request goes to purpleUMe.

More: [reconnection](https://purpleume.com/docs/reconnection/), [server SDKs](https://purpleume.com/docs/server-sdks/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/).
