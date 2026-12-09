# A token endpoint in Bun, without an SDK

A Bun server that hands out purpleUMe connection tokens. It uses no purpleUMe SDK: `Bun.serve` routes the requests, the Ed25519 token is signed with the Web Crypto API (`crypto.subtle`) that Bun has built in, and with one setting changed the server asks `POST /v1/tokens` for it instead. A small sign-in puts the visitor's identity and room in a signed cookie, and `POST /api/token` turns that cookie into a token. The join page is an HTML import: Bun bundles it with `@purpleume/rtc` when it serves it, and `bun build --compile` puts the server and the page in one executable.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. Minting a token is free. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`token.ts`](token.ts) | The token: the signing key derived from the secret, the claims JSON, the Ed25519 signature with `crypto.subtle`, and the `POST /v1/tokens` request |
| [`server.ts`](server.ts) | `Bun.serve` with a `routes` table: the page, `POST /api/session` (sign in), `POST /api/token`, `GET /healthz` |
| [`session.ts`](session.ts) | The signed session cookie (HMAC with `crypto.subtle`), a stand-in for your sign-in |
| [`index.html`](index.html), [`app.ts`](app.ts) | The page: sign in, join with `@purpleume/rtc`, show everyone's video. Bun bundles them |
| [`test/`](test/) | `bun test`: the token against the SDKs' test vectors, and the routes on a real `Bun.serve` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container and the settings for Render and Railway |

## Run it

You need [Bun](https://bun.sh/) 1.4 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/token-bun
   bun install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 or more characters as `ROOM_PASSCODE`. Bun reads `.env` by itself. Then start the server:

   ```sh
   bun run dev
   ```

4. Open http://localhost:8080 in a normal window and in a private window. Type a name, the same room and the passcode in each, and click **Join**. Use headphones or mute the speakers, or the two windows will feed back.

`bun run build` makes `token-server`, one executable with the server and the bundled page; it runs without Bun installed on a computer of the same system (the Dockerfile builds it for Linux).

### On Render or Railway

- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `token-bun/render.yaml`. It asks for `PURPLEUME_API_SECRET` and `ROOM_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `token-bun`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.

The image builds the executable and runs it on the distroless Bun image as a user other than root. The server keeps nothing in memory between requests, so you can run as many instances as you like.

## How it works

1. **Sign-in.** `POST /api/session` takes a name, a room and the passcode. The server checks the passcode, checks the room name, picks the identity itself (`guest-` and 8 hex digits) and puts the three in a cookie with an HMAC, set through Bun's `req.cookies`. The cookie is `HttpOnly` and `SameSite=Strict`, and the token route accepts only `application/json`, which a form on another site cannot send.
2. **The token.** `POST /api/token` opens the cookie and mints a token for that room and identity only: the request body cannot choose either. The grants are written out (camera and microphone, subscribe, no messages), because anything left out of grants is allowed, and the token is valid for 10 minutes to join.
3. **Local signing** (`TOKEN_MODE=local`, the default). As described in [concepts](https://purpleume.com/docs/concepts/): the key id is `key_` and the 26 characters after `pum_sk_`; the Ed25519 seed is `HMAC-SHA256(HMAC-SHA256(secret, "rtc-token-v1"), "rtc-token-ed25519-v1")`. The server imports the seed as a PKCS#8 key with `crypto.subtle.importKey('pkcs8', ..., { name: 'Ed25519' })`, writes the header and the claims, and signs with `crypto.subtle.sign`. The key is imported once and kept. The claims JSON is written by hand in the member order of the SDKs, so the tests can compare the token with their test vectors byte for byte.
4. **POST /v1/tokens** (`TOKEN_MODE=rest`). One `fetch` to `https://api.purpleume.com/v1/tokens` with `Authorization: Bearer <secret>`, the room, identity, name, ttl and grants, and a 10-second `AbortSignal.timeout`. purpleUMe answers `201` with the token; any other answer becomes a `502` from the server, with the status and the error code in the log.
5. **The page.** `server.ts` imports `index.html` and uses it as the `/` route. Bun bundles the page's `app.ts` together with `@purpleume/rtc` from `node_modules`: on the fly with `bun run dev` (with hot reload), and once at build time with `bun build --compile`. Only `server.ts` reads the environment, so the secret never ends up in the bundle. The page passes `getToken` to `Room.connect`, so when the SDK reconnects it posts to `/api/token` again and the server checks the cookie again.

Local signing makes no network call. `POST /v1/tokens` is limited per API key; use it while you wire things up, or when you would rather not keep the signing code in your server.

## Before you go live

- **Who gets a token.** Replace the passcode with your own sign-in, and decide which rooms each person may enter from your own data instead of the room typed on the page.
- **The secret.** It belongs in the environment of the service only: never in a page, a URL, a log or the image. Bun reads `.env` files by itself, which also means a `.env` left in a deployed directory is used: keep it out, as the `.dockerignore` does, and set the variables on the host. The session cookie's HMAC key is derived from the secret here; give your sessions their own secret in your application.
- **Lifetimes.** Tokens last 10 minutes for joining. A participant who is already in the room stays when the token expires; the SDK calls `getToken` when it reconnects.
- **Rate limits.** Put a rate limit on `/api/session` and `/api/token` in front of the server, and set a spending limit in the purpleUMe dashboard.
- **1080p.** To give a room 1080p, add `maxResolution: '1080p'` to the options in `server.ts`. It needs the Business plan; Free and Pro projects refuse those tokens.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)` | Put the complete secret in `.env` (or the service's variables) and restart |
| `Set ROOM_PASSCODE to at least 12 characters` | Choose a longer passcode |
| `Wrong passcode` | The passcode on the page is not `ROOM_PASSCODE` |
| `Sign in first` | The session cookie is missing or older than 8 hours: sign in again |
| `POST /v1/tokens answered 401: unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `POST /v1/tokens answered 429: rate_limited` | Too many tokens for this API key: switch `TOKEN_MODE` back to `local` |
| The page says `unauthorized` at Join | Run `bun test`: a locally signed token that differs from the vectors by one byte is refused |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bash ci.sh
```

installs the packages from `bun.lock`, checks the types, and runs `bun test`: the token signed with Bun's Web Crypto against the test vectors of the purpleUMe SDKs (the seed, the claims JSON and the token, byte for byte), the claims and grants of a minted token, refused rooms, identities and ttls; and the routes on a real `Bun.serve` on a free port: `/healthz`, the page and its bundle without the secret, the message when a setting is missing, a wrong passcode, a changed cookie, a form post, a token for the session's room and identity only, and `POST /v1/tokens` with a stand-in `fetch`, including a `429` turned into a `502`. Then it builds the executable, starts it with empty settings and checks `/healthz` and the page.

More: [documentation](https://purpleume.com/docs/), [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/).
