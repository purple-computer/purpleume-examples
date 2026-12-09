# A token endpoint in Rust with axum

An axum backend for purpleUMe without an SDK: it knows who the user is, decides which room they may enter and what they may send, and returns a short-lived connection token. The token is either signed in Rust with [`ed25519-dalek`](https://crates.io/crates/ed25519-dalek), as the [concepts page](https://purpleume.com/docs/concepts/#connection-tokens) describes, or requested from `POST /v1/tokens` with [`reqwest`](https://crates.io/crates/reqwest); one setting picks which. A test page served by the same binary lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`src/main.rs`](src/main.rs) | Reads the environment once, builds the state and serves the router on `PORT` |
| [`src/app.rs`](src/app.rs) | The router, `AppState`, the error enum, `POST /session`, the grants of each role and `POST /rooms/{room}/token` |
| [`src/token.rs`](src/token.rs) | Local signing: the key id, the Ed25519 key derived from the secret, the claims as JSON, the signature; with tests against the SDKs' token test vectors |
| [`src/api.rs`](src/api.rs) | `POST /v1/tokens` with one `reqwest::Client` and the secret as Bearer |
| [`src/session.rs`](src/session.rs) | The mock sign-in's signed cookie and the `AuthUser` extractor, which answers 401 without a session |
| [`static/index.html`](static/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` 0.1.0-beta.4 from a CDN |
| [`tests/`](tests) | The handlers through the router: sign-in, the room check, the grants in the token, and the `api` mode against a stand-in on 127.0.0.1 |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (a release build on distroless), the Render Blueprint and the Railway settings |
| [`ci.sh`](ci.sh) | What CI runs: `cargo test --locked` |

## Run it

You need Rust 1.88 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-rust-axum
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each). Load it into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   cargo run
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Sign in with the viewer passcode in one of them to watch without sending. Use headphones, or the two windows will feed back.

To have purpleUMe sign the tokens instead, set `PURPLEUME_TOKEN_MODE=api` and restart. The page and the tokens' contents stay the same.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-rust-axum/render.yaml`. Render asks for the secret and the passcodes, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-rust-axum`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `SESSION_COOKIE_SECURE=1` in the service's variables, and give it a public domain.

## How it works

1. **State built once.** `main` reads the environment and builds `AppState`: the Ed25519 signing key derived from the secret, or one `reqwest::Client` with a 5-second connect and 10-second total timeout, plus the passcodes and the rooms. `Router::with_state` shares it with every request; no request derives a key or opens a TLS pool.
2. **Sign-in.** `POST /session` stands in for your sign-in: `HOST_PASSCODE` signs in as a host, `VIEWER_PASSCODE` as a viewer. The handler makes an identity (`user-<random>`) once and puts it with the name, the role and an expiry in a cookie signed with HMAC-SHA256 (`HttpOnly`, `SameSite=Lax`). The `AuthUser` extractor checks the signature and the expiry on every request and rejects with 401 otherwise.
3. **JSON only.** Both `POST` routes refuse anything but `application/json` with 415. A form on another site cannot send JSON without a CORS preflight, and this server answers no preflight, so another site cannot use the cookie.
4. **The token handler.** `POST /rooms/{room}/token` takes `State`, the `AuthUser` and the `Path`. It checks the room's name (400) and that the room is one of `ROOMS` (403), then builds the grants from the role. Every field is set: hosts `publish: true, subscribe: true, sources: ["camera", "microphone", "screen"], message: false`; viewers `publish: false` and `sources: []`, because anything left out of grants is allowed.
5. **Local signing** (`PURPLEUME_TOKEN_MODE=local`, the default). [`src/token.rs`](src/token.rs) takes the key id from the secret (`pum_sk_<id>_...` gives `key_<id>`), derives the seed as `HMAC-SHA256(HMAC-SHA256(secret, "rtc-token-v1"), "rtc-token-ed25519-v1")`, writes the header and the claims as compact JSON in the SDKs' member order, and signs with `SigningKey::sign`. The region is `global`. No request goes to purpleUMe, and the handler does no blocking work.
6. **`POST /v1/tokens`** (`PURPLEUME_TOKEN_MODE=api`). [`src/api.rs`](src/api.rs) posts the room, identity, name, ttl and grants with `bearer_auth(secret)`. purpleUMe fills in the project's default region and checks the account and the region; a refusal becomes 502 with purpleUMe's error code (`unauthorized`, `plan_resolution_limit`, ...).
7. **Errors.** `AppError` implements `IntoResponse`: every failure carries a status code and a short message, and no internal detail.
8. **Short tokens and getToken.** A token can be used to join for 10 minutes; people already in the call stay connected. The page passes `getToken` to `Room.connect`, so the SDK posts to the same route when it reconnects, with the same identity from the cookie.

## Before you go live

- **Your sign-in.** Replace `POST /session` and the passcodes with your own sign-in (tower-sessions, or your identity provider's middleware), keep an `AuthUser` extractor that yields your user, and replace the `ROOMS` check with a lookup of the user's membership in your database. Use your user id as the identity.
- **The session key.** This example derives the cookie's key from the API key secret, so that it needs one secret. Your application has its own; rotating the API key secret then does not sign everybody out.
- **Local or API.** Local signing needs no network and is the fastest. `api` mode costs one HTTP call per token, and purpleUMe checks the account and the region before the user tries to join. The tokens are the same format either way.
- **Another origin.** The page is served by the same binary, so the cookie travels without CORS. If your front end is on another origin, add tower-http's `CorsLayer` for that origin only, with credentials.
- **HTTPS.** Set `SESSION_COOKIE_SECURE=1` when the app is served over `https://`. Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **1080p.** If you add `maxResolution: "1080p"`, check the project's plan first: Free and Pro projects refuse it (`POST /v1/tokens` with 403 `plan_resolution_limit`, a local token at join).
- **Rate limits.** Put a per-user and per-IP limit on `/session` and the token route (tower-governor, or your proxy), and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server` | Put both in `.env` (or the service's variables), load it into your shell and restart. A secret that is not `pum_sk_...` with all its characters gives the same message |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `sign in first` | The cookie is missing or expired (8 hours), or `SESSION_COOKIE_SECURE=1` is set on a plain `http://` address |
| `send JSON` | Send `Content-Type: application/json` with every `POST` |
| `you may not enter this room` | Add the room to `ROOMS` |
| `purpleUMe refused the token: unauthorized` | Only with `PURPLEUME_TOKEN_MODE=api`. Check that the secret is complete and that the key has not been revoked |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
cargo test
```

runs the tests with a made-up secret: every step of the local signing against the token test vectors of the purpleUMe SDKs (in [`tests/fixtures/`](tests/fixtures)), the sign-in and its cookie, the room check, the identity and grants in the token, and the `api` mode against a stand-in for `POST /v1/tokens` on 127.0.0.1. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [reconnection](https://purpleume.com/docs/reconnection/).
