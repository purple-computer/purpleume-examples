# A video call app served by Bun

One Bun process for a whole video call app: `Bun.serve` returns the call page, which it bundles with the browser SDK from an HTML import, signs connection tokens with the [Node.js server SDK](https://purpleume.com/docs/server-sdks/) (`@purpleume/server`, which runs on Bun as it is), and receives webhooks. `bun build --compile` turns the server and the bundled page into one executable for deployment.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`server.ts`](server.ts) | `Bun.serve` with a `routes` table: the page, `POST /api/session` (sign in), `POST /api/token` with `AccessToken.mint`, `POST /api/webhooks`, `GET /healthz` |
| [`index.html`](index.html), [`call.ts`](call.ts) | The call page: sign in, join with `@purpleume/rtc`, show everyone's video, leave. Bun bundles them |
| [`session.ts`](session.ts) | The signed session cookie (HMAC with `node:crypto`), a stand-in for your sign-in |
| [`webhooks.ts`](webhooks.ts) | `verifyWebhookRequest` on the raw body, the event ids already seen, `room.started` and `room.finished` |
| [`test/`](test/) | `bun test` on a real `Bun.serve`: the bundled page, the sign-in, the token's claims, signed and forged webhooks |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container and the settings for Render and Railway |

## Run it

You need [Bun](https://bun.sh/) 1.4 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/bun-server
   bun install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 or more characters as `ROOM_PASSCODE`. Bun reads `.env` by itself. Then start the server with hot reload:

   ```sh
   bun run dev
   ```

4. Open http://localhost:8080 in a normal window and in a private window. Type a name, the same room and the passcode in each, and click **Join**. Use headphones or mute the speakers, or the two windows will feed back.

For the webhooks, add an endpoint in the dashboard with the address `https://<your host>/api/webhooks` (on your computer, through a tunnel such as `cloudflared tunnel --url http://localhost:8080`), and put its signing secret (`whsec_...`) in `.env` as `PURPLEUME_WEBHOOK_SECRET`. The log shows each room that starts and finishes.

`bun run build` makes `call-server`, one executable with the server and the bundled page; it runs without Bun installed on a computer of the same system (the Dockerfile builds it for Linux).

### On Render or Railway

- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `bun-server/render.yaml`. It asks for the API key secret, the passcode and the webhook secret.
- **Railway.** Create a service from this repository with the root directory `bun-server`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.

The image builds the executable and runs it on the distroless Bun image as a user other than root. Run one instance: the list of webhook event ids already handled is kept in the process.

## How it works

1. **The page.** `server.ts` imports `index.html` and uses it as the `/` route. Bun bundles the page's `call.ts` together with `@purpleume/rtc` from `node_modules`: on the fly with `bun run dev`, and once at build time with `bun build --compile`. Only `server.ts` reads the environment, so the secret never ends up in the bundle.
2. **Sign-in.** `POST /api/session` takes a name, a room and the passcode. The server checks the passcode and the room name, picks the identity itself (`guest-` and 8 hex digits) and puts the three in a cookie with an HMAC, set through Bun's `req.cookies`. The cookie is `HttpOnly` and `SameSite=Strict`, and the token route accepts only `application/json`, which a form on another site cannot send.
3. **The token.** `POST /api/token` opens the cookie and calls `AccessToken.mint` with the session's room, identity and name, a 10-minute ttl and written-out grants (camera and microphone, subscribe, no messages), because anything left out of grants is allowed. The SDK signs the Ed25519 token locally with `node:crypto`, which Bun implements: no request to purpleUMe.
4. **Joining.** The page calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and adds a tile for each video track it receives. With `getToken`, the SDK asks `/api/token` again when it reconnects. The room starts when the first person joins and ends when the last one leaves.
5. **Webhooks.** `POST /api/webhooks` reads `req.arrayBuffer()` and passes the bytes and the headers to `verifyWebhookRequest`, which checks `Purpleume-Signature` (HMAC-SHA256 of `<t>.<raw body>`, 5 minutes of tolerance, any of two `v1` values during a secret rotation). A forged or old delivery gets `400`. An event id seen in the last day gets `200 duplicate` and nothing more; any `2xx` ends purpleUMe's retries. `room.finished` logs the room's duration and participant minutes.

## Before you go live

- **Who gets a token.** Replace the passcode with your own sign-in, and decide which rooms each person may enter from your own data instead of the room typed on the page.
- **The secret.** It belongs in the environment of the service only: never in `call.ts`, a URL, a log or the image. Bun reads `.env` files by itself, which also means a `.env` left in a deployed directory is used: keep it out, as the `.dockerignore` does. The session cookie's HMAC key is derived from the API key secret here; give your sessions their own secret in your application.
- **Webhook ids.** They are kept in memory, so a restart forgets them and a second instance has its own list. With more than one instance, record the ids in a database with the id as the key, as [`webhooks`](../webhooks/) does, and catch up from `GET /v1/events`.
- **Rate limits.** Put a rate limit on `/api/session` and `/api/token` in front of the server, and set a spending limit in the purpleUMe dashboard.
- **1080p.** To give a room 1080p, add `maxResolution: '1080p'` to `mint` in `server.ts`. It needs the Business plan; Free and Pro projects refuse those tokens.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)` | Put the complete secret in `.env` (or the service's variables) and restart |
| `Set ROOM_PASSCODE to at least 12 characters` | Choose a longer passcode |
| `Wrong passcode` | The passcode on the page is not `ROOM_PASSCODE` |
| `Sign in first` | The session cookie is missing or older than 8 hours: sign in again |
| The page says `unauthorized` at Join | Check that the secret is complete and that the key has not been revoked |
| `Set PURPLEUME_WEBHOOK_SECRET` (500) on `/api/webhooks` | Add the endpoint's signing secret to the variables |
| `invalid signature` (400) for every delivery | The secret is not the one of this endpoint, or a proxy changed the body |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bash ci.sh
```

installs the packages from `bun.lock`, checks the types, and runs `bun test` on a real `Bun.serve` with a made-up API key secret: `/healthz`, the page and its bundle (with the SDK and without the secret), the message when a setting is missing, a wrong passcode, a bad room, a form post, a changed cookie, a token whose claims (room, identity, name, ttl, grants) come from the session only; and webhooks signed with the SDK's `signWebhook`: accepted once, a repeat answered `duplicate`, a wrong secret, a body with one space more and an old timestamp refused. Then it builds the executable, starts it with empty settings and checks `/healthz` and the page.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
