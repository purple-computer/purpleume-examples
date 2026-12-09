# A token endpoint in Ruby (Sinatra)

A small Sinatra backend for purpleUMe, without a purpleUMe SDK: it knows who the user is, decides which room they may enter and what they may send, and returns a short-lived connection token. The token comes one of two ways, chosen with `TOKEN_MODE`: **`rest`** asks the REST API (`POST /v1/tokens`, with `Net::HTTP`), and **`local`** signs the Ed25519 JWT in the process with Ruby's OpenSSL, as the [concepts page](https://purpleume.com/docs/concepts/) describes, so issuing a token needs no request. A test page served by Sinatra lets two browsers call each other through it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.rb`](app.rb) | The Sinatra app: `POST /api/login` (a stand-in for your sign-in), `POST /api/token`, the page and `GET /healthz` |
| [`lib/tokens.rb`](lib/tokens.rb) | The grants of each role and `Tokens.mint_for(user, room, ...)`, the one method that issues a token, by REST or locally |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb) | Local signing with OpenSSL: the key from the API key secret, the header and claims, the Ed25519 signature |
| [`config.ru`](config.ru) | The settings from the environment and the session cookie; Puma starts it |
| [`public/index.html`](public/index.html) | The test page: signs in, asks for a token, joins with `@purpleume/rtc` from a CDN |
| [`test/`](test/) | Minitest: local signing against the token vectors of the server SDKs, the grants, the REST call with a stand-in, every route with `Rack::Test` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container (Puma), the Render Blueprint, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with Bundler and OpenSSL 3 (for Ed25519; Ruby's own builds have it), and a purpleUMe account. Puma compiles a C extension, so a C compiler must be installed.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-ruby
   bundle install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each), then start the server:

   ```sh
   set -a; . ./.env; set +a
   bundle exec puma --port 3000 config.ru
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Sign in with the host passcode in both, pick the room `lobby` and click **Join**. Use headphones, or the two windows will feed back.
5. Stop the server, set `TOKEN_MODE=local`, start it again and join once more: the call works the same, and the log shows `(local)` after each token.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-ruby/render.yaml`. Render asks for the secret and the passcodes, generates `SESSION_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-ruby`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE`, `TOKEN_MODE`, a long random `SESSION_SECRET` and `SESSION_COOKIE_SECURE=1` in the service's variables, and give it a public domain.

## How it works

1. **Sign-in.** `POST /api/login` stands in for Devise, OmniAuth or your identity provider: `HOST_PASSCODE` signs in as a host, `VIEWER_PASSCODE` as a viewer. The route makes an identity (`user-<random>`) once and stores it with the name and the role in the session, a cookie that `Rack::Session::Cookie` signs and encrypts.
2. **The token route.** A `before "/api/token"` filter answers 401 without a session. The route takes only the room from the JSON body, checks its name (400) and that the user may enter it (403), and calls `Tokens.mint_for`. The identity and the grants come from the session, never from the request.
3. **Grants per role.** Hosts: `publish: true, subscribe: true, sources: camera, microphone, screen, message: false`. Viewers: `publish: false` and `sources: []`. Every field is written out, because anything left out is allowed.
4. **`TOKEN_MODE=rest`.** `mint_for` posts `{room, identity, name, ttl: 600, grants}` to `https://api.purpleume.com/v1/tokens` with the API key secret as the bearer token and returns `token` from the `201` answer. A refusal or a network failure becomes `502` for the page, and the log has the API's error code.
5. **`TOKEN_MODE=local`.** [`lib/purpleume_token.rb`](lib/purpleume_token.rb) takes the key id from the secret (`pum_sk_<id>_...` gives `key_<id>`), derives the seed with `HMAC-SHA256(secret, "rtc-token-v1")` and then `HMAC-SHA256(that, "rtc-token-ed25519-v1")`, makes an Ed25519 key of it with OpenSSL, writes the header (`alg: EdDSA`, `kid`) and the claims (`iss`, `aud: rtc`, `sub`, `jti`, `iat`, `nbf`, `exp`, `room`, `region: global`, `name`, `grants`), and signs them. The tests compare its output, byte for byte, with the token vectors that the server SDKs are tested against.
6. **Which to use.** `rest` keeps all signing at purpleUMe, for one request per token. `local` needs no request and keeps working when the API cannot be reached, but you keep the derivation in step with the concepts page. Both give the same kind of token.
7. **Short tokens and getToken.** A token can be used to join for 10 minutes; people already in the call stay connected. The page passes `getToken` to `Room.connect`, so the SDK posts to the same route when it reconnects, with the same identity from the session.

## Before you go live

- **Your sign-in.** Replace `/api/login` and the passcodes with your identity provider, and replace `Tokens.may_enter?` with a lookup of the user's membership in your database. Use your user id as the identity.
- **SESSION_SECRET.** Set your own. Without it, this example derives the cookie key from the API key secret, so rotating the key signs everybody out.
- **Another origin.** The page is served by Sinatra, so the session cookie travels without CORS. If your front end is on another origin, allow that origin only, with credentials (`rack-cors`).
- **HTTPS.** Set `SESSION_COOKIE_SECURE=1` when the app is served over `https://`. Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **1080p.** If you add `maxResolution: "1080p"` to the claims, check the project's plan first: Free and Pro projects refuse it.
- **Rate limits.** Put a per-user and per-IP limit on `/api/login` and `/api/token` (`rack-attack`, or your proxy), and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, HOST_PASSCODE (12 characters or more) and TOKEN_MODE (rest or local) on the server` | Put them in `.env` (or the service's variables) and restart |
| `could not get a token from purpleUMe` (502), and `POST /v1/tokens answered 401: unauthorized` in the log | The API key secret is incomplete or the key was revoked |
| `could not reach api.purpleume.com` in the log | The server has no outbound HTTPS; use `TOKEN_MODE=local` or open the network |
| `ArgumentError: PURPLEUME_API_SECRET is not an API key secret` in local mode | Check that the secret is complete, starting with `pum_sk_` |
| `wrong passcode` | Type `HOST_PASSCODE` or `VIEWER_PASSCODE` exactly |
| `sign in first` | The session cookie is missing or expired (8 hours), or `SESSION_COOKIE_SECURE=1` is set on a plain `http://` address |
| `you may not enter this room` | Add the room to `ROOMS` |
| `unauthorized` when joining | In local mode, the secret is not the one of this project's key, or the key was revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |

## Test

```sh
bundle exec rake test
```

runs the tests with a made-up secret: local signing compared with every token vector of the server SDKs (the key id, the derived seed and public key, the header, the claims in order with their escaping, the token), the grants of each role, the room check, the REST call with the secret as bearer token through a stand-in, sign-in, the token route and its refusals, and `config.ru` with the session cookie. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs the same tests with the locked gems and, where Docker is available, builds the image and checks `/healthz`.

More: [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [web SDK](https://purpleume.com/docs/web-sdk/), [reconnection](https://purpleume.com/docs/reconnection/).
