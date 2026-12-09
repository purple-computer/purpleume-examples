# A token endpoint in Elixir with Phoenix

A Phoenix app that gives purpleUMe connection tokens to signed-in users, and a page that joins the room with the browser SDK. There is no purpleUMe SDK for Elixir, so the token is signed locally with Erlang's `:crypto` (Ed25519), following the four steps of the [concepts page](https://purpleume.com/docs/concepts/); the tests sign the claims of the SDKs' test vectors and expect the SDKs' tokens byte for byte. The token route sits behind the same session and CSRF protection as the rest of the app. Nothing here calls the network to mint a token.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`lib/token_phoenix/purpleume_token.ex`](lib/token_phoenix/purpleume_token.ex) | Local signing: the key id, the Ed25519 seed from two HMAC-SHA256, the JSON written by hand, `:crypto.sign(:eddsa, ...)` |
| [`lib/token_phoenix/access.ex`](lib/token_phoenix/access.ex) | Who may get a token and what it allows: the passcode check, the identity, the grants and the lifetime |
| [`lib/token_phoenix_web/controllers/token_controller.ex`](lib/token_phoenix_web/controllers/token_controller.ex) | `POST /api/rooms/:room/token`: the identity from the session, the token as JSON |
| [`lib/token_phoenix_web/controllers/session_controller.ex`](lib/token_phoenix_web/controllers/session_controller.ex) | `POST /session` and `DELETE /session`: the sign-in that stands in for yours |
| [`lib/token_phoenix_web/router.ex`](lib/token_phoenix_web/router.ex), [`endpoint.ex`](lib/token_phoenix_web/endpoint.ex) | The routes and their pipelines (session, `protect_from_forgery`), `GET /healthz`, the session cookie |
| [`lib/token_phoenix_web/controllers/page_html/index.html.eex`](lib/token_phoenix_web/controllers/page_html/index.html.eex), [`priv/static/assets/app.js`](priv/static/assets/app.js) | The page: sign-in form, then the room with Join and Leave |
| [`priv/static/assets/vendor/purpleume-rtc.js`](priv/static/assets/vendor/purpleume-rtc.js) | `@purpleume/rtc` 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports, loaded with an import map |
| [`test/`](test) | The SDKs' token vectors (`test/fixtures/`), and the routes with the CSRF check on |
| [`config/runtime.exs`](config/runtime.exs) | The settings from the environment, read when the server or the release starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | A release (`mix release`) in a container, the Render Blueprint, the Railway settings and the checks CI runs |

## Run it

You need Elixir 1.17 or later on Erlang/OTP 26 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Get the dependencies and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-elixir-phoenix
   mix deps.get
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, a passcode of 12 or more characters as `ROOM_PASSCODE`, and a `SECRET_KEY_BASE` from `mix phx.gen.secret`. Load the file and start the server:

   ```sh
   set -a; . ./.env; set +a
   mix phx.server
   ```

4. Open http://localhost:8080, enter a name and the passcode, and press **Join** with the room `standup`.
5. Open it again in a private window, sign in with another name and join the same room. Each window shows the other's camera. Use headphones, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `token-elixir-phoenix/render.yaml`. Render asks for the API key secret and the passcode, generates `SECRET_KEY_BASE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `token-elixir-phoenix`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `ROOM_PASSCODE`, `SECRET_KEY_BASE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Signing in.** `POST /session` compares the passcode in constant time, renews the session, and keeps an identity the server picks (`guest-` and 8 hex digits) and the name in Phoenix's signed session cookie. In your app, this is your own sign-in, and the identity is your user id.
2. **The token route.** `POST /api/rooms/:room/token` is in a pipeline with `fetch_session` and `protect_from_forgery`, like the pages. The page reads the CSRF token from the `csrf-token` meta tag and sends it in the `x-csrf-token` header. Without a session the answer is 401; without the CSRF token, 403.
3. **What the token allows.** [`access.ex`](lib/token_phoenix/access.ex) writes the grants out (`publish`, `subscribe`, `sources: ["camera", "microphone"]`, `message: false`), because a token without grants allows everything. It is valid for ten minutes. The identity and the name come from the session, never from the request.
4. **Signing without an SDK.** [`purpleume_token.ex`](lib/token_phoenix/purpleume_token.ex) takes the key id from the secret (`pum_sk_<26 characters>_...` gives `key_<26 characters>`), derives the Ed25519 seed with `:crypto.mac(:hmac, :sha256, ...)` twice (`"rtc-token-v1"`, then `"rtc-token-ed25519-v1"`), writes the header and the claims as compact JSON in the SDKs' member order and escaping, encodes them with `Base.url_encode64(padding: false)`, and signs with `:crypto.sign(:eddsa, :none, input, [seed, :ed25519])`. The JSON is written by hand rather than with Jason: the member order and the escaping must be those of the SDKs.
5. **Joining.** The page calls `Room.connect(token, { getToken })`; the SDK calls `getToken` again when a reconnect needs a fresh token, and the route checks the session again. It publishes the camera and the microphone and attaches each remote track as it is subscribed.
6. **The settings.** [`config/runtime.exs`](config/runtime.exs) reads `PURPLEUME_API_SECRET`, `ROOM_PASSCODE`, `SECRET_KEY_BASE`, `TRUST_PROXY` and `PORT` when the server or the release starts. Without the API key secret, the app still starts, `GET /healthz` answers, and the token route says what is missing.

`POST /v1/tokens` is the other way to get a token: send the room, the identity and the grants with `Authorization: Bearer <secret>` and read `token` from the answer. See [token-without-sdk](../token-without-sdk) and the [REST API reference](https://purpleume.com/docs/api/). Local signing makes no network call and is not rate limited.

## Before you go live

- **Who gets a token.** Replace the passcode with your own sign-in (`mix phx.gen.auth`, or the one you have), take the identity from your user, and decide from your data which rooms a user may join. Here any valid room name is accepted.
- **SECRET_KEY_BASE.** Set your own; Render's Blueprint generates one. When it is empty, the app makes a random one at each start, and everyone has to sign in again after a restart.
- **The secret.** It stays in the server's environment. The page receives tokens only.
- **1080p.** A token with `max_resolution: "1080p"` is for the Business plan and up; Free and Pro projects refuse it.
- **Rate limits.** Put a per-user limit on the sign-in and the token route (for example with a plug and ETS, or your proxy), and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`. Behind Render or Railway, `TRUST_PROXY=1` marks the session cookie `Secure`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env`, load it again and restart, or set it in the service's variables |
| `Set ROOM_PASSCODE to at least 12 characters` | Choose a longer passcode and restart |
| `Wrong passcode.` | The passcode is not `ROOM_PASSCODE` |
| `The server answered 403.` when joining | The CSRF check failed: reload the page so that it has a fresh CSRF token |
| `Sign in first.` | The session ended (a restart without `SECRET_KEY_BASE`): sign in again |
| `unauthorized` when joining | Check that the secret is complete and that the key has not been revoked; `bash ci.sh` checks the signing against the vectors |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bash ci.sh
```

gets the locked dependencies, checks the formatting, compiles with warnings as errors and runs `mix test`: every step of the signing against the SDKs' token vectors (the key id, the derived keys, the public key, the header, the claims JSON and the token), minting and its refusals, and the routes with the CSRF check on (the sign-in, the token's room, identity, lifetime and grants, no token without a session or without the CSRF token, a bad room name, and 500 without the secret). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/).
