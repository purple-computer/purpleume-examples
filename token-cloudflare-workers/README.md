# A token endpoint on Cloudflare Workers, without an SDK

A Cloudflare Worker that hands out purpleUMe connection tokens. Workers run on V8 isolates rather than Node.js, so this example uses no purpleUMe server SDK: the Worker signs the Ed25519 token itself with the Web Crypto API (`crypto.subtle`), or, with one setting changed, asks `POST /v1/tokens` for it. A small sign-in puts the visitor's identity and room in a signed cookie, and `POST /api/token` turns that cookie into a token. The page that joins the call is served from the same Worker as static assets.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. Minting a token is free. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`src/token.ts`](src/token.ts) | The token: the signing key derived from the secret, the claims JSON, the Ed25519 signature with `crypto.subtle`, and the `POST /v1/tokens` subrequest |
| [`src/index.ts`](src/index.ts) | The Worker's routes: `POST /api/session` (sign in), `POST /api/token`, `GET /healthz`; everything else is a static file |
| [`src/session.ts`](src/session.ts) | The signed session cookie (HMAC with `crypto.subtle`), a stand-in for your sign-in |
| [`public/index.html`](public/index.html) | The page: sign in, join with `@purpleume/rtc` from a CDN, show everyone's video |
| [`wrangler.jsonc`](wrangler.jsonc) | The Worker's settings: the entry point, the static assets and `TOKEN_MODE` |
| [`test/`](test/) | Tests that run in workerd: the token against the SDKs' test vectors, and the routes |

## Run it

You need Node.js 20.9 or later and a purpleUMe account. Running on your computer needs no Cloudflare account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.dev.vars` file, which Wrangler reads on your computer:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-cloudflare-workers
   npm install
   cp .env.example .dev.vars
   ```

3. Put the secret in `.dev.vars` as `PURPLEUME_API_SECRET`, and a passcode of 12 or more characters as `ROOM_PASSCODE`. Then start the Worker:

   ```sh
   npm run dev
   ```

4. Open http://localhost:8787 in a normal window and in a private window. Type a name, the same room and the passcode in each, and click **Join**. Use headphones or mute the speakers, or the two windows will feed back.

### On Cloudflare

```sh
npx wrangler login
npx wrangler secret put PURPLEUME_API_SECRET
npx wrangler secret put ROOM_PASSCODE
npx wrangler deploy
```

`wrangler secret put` asks for the value, so it stays out of your shell history and out of `wrangler.jsonc`. The Worker is then at `https://token-cloudflare-workers.<your subdomain>.workers.dev`. Run `npx wrangler tail` to see its logs while you try it.

## How it works

1. **Sign-in.** `POST /api/session` takes a name, a room and the passcode. The Worker checks the passcode, checks the room name, picks the identity itself (`guest-` and 8 hex digits) and puts the three in a cookie with an HMAC. The cookie is `HttpOnly` and `SameSite=Strict`, and the token route accepts only `application/json`, which a form on another site cannot send.
2. **The token.** `POST /api/token` opens the cookie and mints a token for that room and identity only: the request body cannot choose either. The grants are written out (camera and microphone, subscribe, no messages), because anything left out of grants is allowed, and the token is valid for 10 minutes to join.
3. **Local signing** (`TOKEN_MODE=local`, the default). As described in [concepts](https://purpleume.com/docs/concepts/): the key id is `key_` and the 26 characters after `pum_sk_`; the Ed25519 seed is `HMAC-SHA256(HMAC-SHA256(secret, "rtc-token-v1"), "rtc-token-ed25519-v1")`. The Worker imports the seed as a PKCS#8 key with `crypto.subtle.importKey('pkcs8', ..., { name: 'Ed25519' })`, writes the header and the claims, and signs with `crypto.subtle.sign`. The key is kept in a module variable, so a warm isolate imports it once. The claims JSON is written by hand in the member order of the SDKs, so the tests can compare the token with their test vectors byte for byte.
4. **POST /v1/tokens** (`TOKEN_MODE=rest`). One `fetch` to `https://api.purpleume.com/v1/tokens` with `Authorization: Bearer <secret>` and the room, identity, name, ttl and grants. purpleUMe answers `201` with the token; any other answer becomes a `502` from the Worker, with the status and the error code in the log.
5. **The page.** `public/index.html` passes `getToken` to `Room.connect`, so when the SDK reconnects it posts to `/api/token` again and the Worker checks the cookie again. The page and the API are on the same hostname, so no CORS headers are needed.

Local signing costs no subrequest and works the same wherever the Worker runs. `POST /v1/tokens` is limited per API key; use it while you wire things up, or when you would rather not keep the signing code in your Worker.

## Before you go live

- **Who gets a token.** Replace the passcode with your own sign-in, or put the Worker behind [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) and take the identity from the `Cf-Access-Jwt-Assertion` header after validating it. Decide which rooms each person may enter from your own data (D1, or claims in your session) instead of the room typed on the page.
- **The secret.** It lives in Worker secrets only: never in `wrangler.jsonc`, a page or a log. The session cookie's HMAC key is derived from it here; give your sessions their own secret in your application.
- **Lifetimes.** Tokens last 10 minutes for joining. A participant who is already in the room stays when the token expires; the SDK calls `getToken` when it reconnects.
- **Rate limits.** Put a [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) on `/api/*`, and set a spending limit in the purpleUMe dashboard.
- **1080p.** To give a room 1080p, add `maxResolution: '1080p'` to the options in `src/index.ts`. It needs the Business plan; Free and Pro projects refuse those tokens.
- **The SDK on the page** comes from the jsDelivr CDN with an integrity hash. In your application, serve it from your own site or bundle it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)` | Put the complete secret in `.dev.vars` and restart `npm run dev`; on Cloudflare, `npx wrangler secret put PURPLEUME_API_SECRET` |
| `Set ROOM_PASSCODE to at least 12 characters` | Choose a longer passcode, in `.dev.vars` or with `wrangler secret put` |
| `Wrong passcode` | The passcode on the page is not `ROOM_PASSCODE` |
| `Sign in first` | The session cookie is missing or older than 8 hours: sign in again |
| `POST /v1/tokens answered 401: unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `POST /v1/tokens answered 429: rate_limited` | Too many tokens for this API key: switch `TOKEN_MODE` back to `local` |
| The page says `unauthorized` at Join | Run `npm test`: a locally signed token that differs from the vectors by one byte is refused |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests in workerd, the runtime of Cloudflare Workers, with [`@cloudflare/vitest-plugin`](https://developers.cloudflare.com/workers/testing/vitest-integration/): the derived key, the claims JSON and the token of each of the SDKs' test vectors (in [`test/testdata/`](test/testdata/)), then the routes: no session, a wrong passcode, a bad room, a changed cookie, a form post, the claims of a signed token, `POST /v1/tokens` with `fetch` stubbed, and its failure. `npm run typecheck` checks the types.

More: [documentation](https://purpleume.com/docs/), [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).
