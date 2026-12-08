# A token endpoint in Express

Every purpleUMe client joins a room with a connection token, and only your server can sign one, because it holds the API key secret. This example is that server in Express: a sign-in, a `POST /token` route that decides who may enter which room with what rights, and the `POST /webhooks` route most applications add next to it. A small test page in `public/` lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: `POST /login` (a stand-in for your sign-in), `POST /token`, `POST /webhooks`, CORS, the rate limit and `GET /healthz` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/index.html`](public/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` from a CDN |
| [`test/app.test.mjs`](test/app.test.mjs) | Tests of the sign-in, the room check, the grants, CORS, the rate limit and the webhook signature |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-node-express
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each), then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Use headphones, or the two windows will feed back. Sign in with the viewer passcode instead to watch without publishing.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-node-express/render.yaml`. Render asks for the secret and the passcodes, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-node-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Sign-in.** `POST /login` stands in for your own login. Whoever knows `HOST_PASSCODE` becomes a host, whoever knows `VIEWER_PASSCODE` a viewer. The server makes an identity (`user-<random>`) once and keeps it, the name and the role in a signed, HttpOnly session cookie. In your application, your existing session middleware sets `req.user` instead.
2. **The token route.** `POST /token` reads `req.user` from the cookie (401 without one), checks that the room in the body is one of `ROOMS` (403 otherwise), and calls `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl: 600, grants })`. The identity and the grants come from the session, never from the body: a client that sends `"identity": "admin"` still gets its own.
3. **Grants per role.** Hosts get `publish`, `subscribe` and the sources camera, microphone and screen; viewers get `publish: false` and an empty `sources` list. Both get `message: false`, because the page has no chat. Every field is written out, because anything left out of `grants` is allowed.
4. **Short tokens and getToken.** A token can be used to join for 10 minutes. People already in the call stay connected after that. The page passes `getToken` to `Room.connect`, and the SDK calls the same route when it reconnects; the session cookie keeps the identity the same.
5. **CORS and the rate limit.** `CORS_ORIGINS` lists the other origins of your front end that may call `/login` and `/token` with credentials; others get no CORS headers. `express-rate-limit` allows 20 requests a minute per IP address on both routes.
6. **Webhooks.** `POST /webhooks` is registered before `express.json()` with its own `express.raw()` parser, because the signature covers the exact bytes. `verifyWebhook` checks the signature and the timestamp, then the route skips event ids it has seen.

## Webhooks (optional)

1. Make the server reachable over `https://` (a deploy, or a tunnel to port 3000).
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks`.
3. Put its signing secret (`whsec_...`) in `PURPLEUME_WEBHOOK_SECRET` and restart. Each event appears in the log as `webhook <type> <room> <identity>`.

## Before you go live

- **Your sign-in.** Replace `POST /login` and the passcodes with your own authentication, and replace the `ROOMS` check with a lookup of the user's membership in your database. Take the identity from your user id, so it is the same on every device.
- **Sessions.** The cookie is signed with a key derived from the API key secret, so rotating the secret signs everybody out. With your own session store this code goes away.
- **Front end on another site.** The cookie is `SameSite=Lax`, which browsers send to the same site only (`app.example.com` and `api.example.com` are the same site). For a front end on a different site, send a bearer token from your own auth instead of the cookie.
- **The rate limit.** It is counted in memory, per instance. With several instances, give `express-rate-limit` a shared store (Redis), and set a spending limit in the dashboard.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then `req.ip` is the client and the cookie is marked `Secure`.
- **Webhook event ids.** They are kept in memory and forgotten on restart. Store them in your database with a unique index.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server` | Put both in `.env` (or the service's variables) and restart |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `sign in first` | The session cookie is missing or expired (8 hours). Sign in again; a front end on another origin needs `CORS_ORIGINS` and `credentials: 'include'` |
| `you may not enter this room` | Add the room to `ROOMS` |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| `too many requests` | Wait a minute; each IP address gets 20 requests a minute |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the signing secret of that endpoint, and that nothing in front of the server re-encodes the body |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
npm test
```

runs the tests of the app with a made-up secret: sign-in, the room check, the identity and grants in the token, CORS, the rate limit and the webhook signature. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/), [reconnection](https://purpleume.com/docs/reconnection/).
