# A token endpoint in Ruby on Rails

A Rails backend for purpleUMe without an SDK: it knows who the user is, decides which room they may enter and what they may send, and returns a short-lived connection token. The token is either signed in Ruby with the standard `openssl` library, as the [concepts page](https://purpleume.com/docs/concepts/#connection-tokens) describes, or requested from `POST /v1/tokens`; one setting picks which. A test page served by Rails lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | `POST /session` (a stand-in for your sign-in), `POST /rooms/:room_id/token`, the page and `GET /healthz` |
| [`app/controllers/tokens_controller.rb`](app/controllers/tokens_controller.rb) | The token action: the room's name (400), the policy (403), the token, and 502 when purpleUMe refuses |
| [`app/policies/room_policy.rb`](app/policies/room_policy.rb) | `RoomPolicy#join?`: who may enter which room, in the shape of a Pundit policy |
| [`app/services/connection_token.rb`](app/services/connection_token.rb) | The grants of each role and `ConnectionToken.issue(user:, room:)`, the one place that issues a token |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb) | Local signing: the key id, the Ed25519 key derived from the secret, the claims as JSON, the signature |
| [`lib/purpleume_api.rb`](lib/purpleume_api.rb) | `POST /v1/tokens` with `Net::HTTP` and the secret as Bearer |
| [`app/controllers/sessions_controller.rb`](app/controllers/sessions_controller.rb), [`app/models/user.rb`](app/models/user.rb) | The mock sign-in: a passcode per role, and the user kept in Rails' session cookie |
| [`app/views/`](app/views) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` 0.1.0-beta.4 from a CDN |
| [`test/`](test) | The SDKs' token test vectors, the sign-in, the room check, the grants in the token, and the `api` mode against a stand-in |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container (Puma), the Render Blueprint and the Railway settings |
| [`ci.sh`](ci.sh) | What CI runs: `bundle install` and `bin/rails test` |

## Run it

You need Ruby 3.3 or later with Bundler, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-rails
   bundle install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each). Load it into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Sign in with the viewer passcode in one of them to watch without sending. Use headphones, or the two windows will feed back.

To have purpleUMe sign the tokens instead, set `PURPLEUME_TOKEN_MODE=api` and restart. The page and the tokens' contents stay the same.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-rails/render.yaml`. Render asks for the secret and the passcodes, generates `SECRET_KEY_BASE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-rails`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE`, `SECRET_KEY_BASE` (from `bin/rails secret`) and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Sign-in.** `POST /session` stands in for Devise or your identity provider: `HOST_PASSCODE` signs in as a host, `VIEWER_PASSCODE` as a viewer. The controller makes an identity (`user-<random>`) once and stores it with the name and the role in Rails' session cookie, which Rails signs and encrypts. `reset_session` drops the old CSRF token, so the answer carries the new one for the page.
2. **The token action.** `POST /rooms/:room_id/token` is protected by `protect_from_forgery`; the page sends the `X-CSRF-Token` header from the meta tag. The action checks the room's name (400) and `RoomPolicy#join?` (403), then calls `ConnectionToken.issue(user: current_user, room:)`. The identity and the grants come from the session, never from the request.
3. **Grants per role.** Hosts: `publish: true, subscribe: true, sources: ["camera", "microphone", "screen"], message: false`. Viewers: `publish: false` and `sources: []`. Every field is written out, because anything left out of grants is allowed.
4. **Local signing** (`PURPLEUME_TOKEN_MODE=local`, the default). [`lib/purpleume_token.rb`](lib/purpleume_token.rb) takes the key id from the secret (`pum_sk_<id>_...` gives `key_<id>`), derives the Ed25519 seed as `HMAC-SHA256(HMAC-SHA256(secret, "rtc-token-v1"), "rtc-token-ed25519-v1")`, writes the header and the claims as compact JSON in the SDKs' member order, and signs with `OpenSSL::PKey#sign(nil, ...)`. The region is `global`. No request goes to purpleUMe.
5. **`POST /v1/tokens`** (`PURPLEUME_TOKEN_MODE=api`). [`lib/purpleume_api.rb`](lib/purpleume_api.rb) posts the room, identity, name, ttl and grants with the secret as Bearer, with a 5-second connect and 10-second read timeout. purpleUMe fills in the project's default region and checks the account and the region; a refusal becomes 502 with purpleUMe's error code (`unauthorized`, `plan_resolution_limit`, ...).
6. **Short tokens and getToken.** A token can be used to join for 10 minutes; people already in the call stay connected. The page passes `getToken` to `Room.connect`, so the SDK posts to the same action when it reconnects, with the same identity from the session.

## Before you go live

- **Your sign-in.** Replace `SessionsController` and the passcodes with Devise or your identity provider, and replace `RoomPolicy#join?` with a lookup of the user's membership in your database (or a Pundit policy). Use your user id as the identity.
- **SECRET_KEY_BASE.** Without it, this example derives Rails' `secret_key_base` from the API key secret, so that it needs one secret on your computer. Set your own (`bin/rails secret`); rotating the API key secret then does not sign everybody out.
- **Local or API.** Local signing needs no network and is the fastest. `api` mode costs one HTTP call per token, and purpleUMe checks the account and the region before the user tries to join. The tokens are the same format either way.
- **Another origin.** The page is served by Rails, so the session cookie travels without CORS. For a mobile app or a front end on another origin, put the token action under an API namespace with token authentication instead of the session cookie; `ConnectionToken` stays the same.
- **HTTPS.** Set `TRUST_PROXY=1` behind a proxy that ends HTTPS (Render, Railway). Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **1080p.** If you add `maxResolution: "1080p"`, check the project's plan first: Free and Pro projects refuse it (`POST /v1/tokens` with 403 `plan_resolution_limit`, a local token at join).
- **Rate limits.** Put a per-user and per-IP limit on `/session` and the token action (Rails' `rate_limit`, or your proxy), and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server` | Put both in `.env` (or the service's variables), load it into your shell and restart |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `sign in first` | The session cookie is missing or expired (8 hours), or `TRUST_PROXY=1` is set on a plain `http://` address |
| `reload the page and try again` | The CSRF token is stale (for example after signing in in another tab). Reload the page |
| `you may not enter this room` | Add the room to `ROOMS` |
| `purpleUMe refused the token: unauthorized` | Only with `PURPLEUME_TOKEN_MODE=api`. Check that the secret is complete and that the key has not been revoked |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
bundle install
bin/rails test
```

runs the tests with a made-up secret: every step of the local signing against the token test vectors of the purpleUMe SDKs (in [`test/fixtures/files/`](test/fixtures/files)), the sign-in, the room check, the identity and grants in the token, and the `api` mode against a stand-in for `POST /v1/tokens`. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [reconnection](https://purpleume.com/docs/reconnection/).
