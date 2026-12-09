# A video call app with Deno Fresh

A video call in [Fresh](https://fresh.deno.dev/) 2. Every page is rendered on the server, and the call is the one island that runs in the browser: it asks a Fresh route for a token, joins the room with the browser SDK (`@purpleume/rtc`), publishes the camera and microphone and shows everyone's video. The token route signs the token with the [Node.js server SDK](https://purpleume.com/docs/server-sdks/) (`@purpleume/server`), which Deno runs from npm. A sign-in form with a passcode stands in for your own sign-in.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`islands/CallRoom.tsx`](islands/CallRoom.tsx) | The call: `Room.connect` with the token, publish, a tile per video, Leave; disconnects when the island goes away |
| [`routes/room/[name].tsx`](routes/room/[name].tsx) | The room page: redirects to the sign-in unless the session is for this room, renders `CallRoom` |
| [`routes/api/token.ts`](routes/api/token.ts), [`lib/token.ts`](lib/token.ts) | `POST /api/token`: a token for the session's room and identity, signed with `AccessToken` |
| [`routes/index.tsx`](routes/index.tsx), [`routes/session.ts`](routes/session.ts) | The sign-in form (no JavaScript) and `POST /session`, which sets the cookie and opens the room |
| [`routes/_middleware.ts`](routes/_middleware.ts), [`lib/session.ts`](lib/session.ts) | The signed session cookie, read on every request into `ctx.state.session` |
| [`start.ts`](start.ts) | The production entry: serves the build in `_fresh/` on `PORT` |
| [`lib/lib_test.ts`](lib/lib_test.ts) | Tests of the cookie, the token's claims and the settings |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container and the settings for Render and Railway |

## Run it

You need [Deno](https://docs.deno.com/runtime/) 2.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/deno-fresh
   deno install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 or more characters as `ROOM_PASSCODE`. Then start the development server:

   ```sh
   deno task dev
   ```

4. Open the address it prints (http://localhost:5173) in a normal window and in a private window. Type a name, the same room and the passcode in each, and click **Join**. Use headphones or mute the speakers, or the two windows will feed back.

For production, `deno task build` writes the app to `_fresh/`, and `PORT=8080 deno task start` serves it with the variables from the environment.

### On Render or Railway

- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `deno-fresh/render.yaml`. It asks for `PURPLEUME_API_SECRET` and `ROOM_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `deno-fresh`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.

The image builds the app and runs `start.ts` on the distroless Deno image as a user other than root. The server keeps nothing in memory between requests, so you can run as many instances as you like.

## How it works

1. **Sign-in.** The home page is a plain HTML form. `POST /session` checks the passcode and the room name, picks the identity itself (`guest-` and 8 hex digits), puts the identity, the name and the room in an `HttpOnly`, `SameSite=Strict` cookie with an HMAC, and redirects to `/room/<name>`.
2. **The session.** `routes/_middleware.ts` opens the cookie on every request and puts the session on `ctx.state`. The room page redirects back to the form unless the session is for that room.
3. **The island.** `routes/room/[name].tsx` renders the page on the server and includes `<CallRoom room name />`. An island's props are serialised into the HTML, so the token is not a prop: the island fetches its own, and a page cached in front of the server never carries a token.
4. **The token.** `POST /api/token` accepts only `application/json`, which a form on another site cannot send, and calls `AccessToken.mint` with the session's room, identity and name, a 10-minute ttl and written-out grants (camera and microphone, subscribe, no messages), because anything left out of grants is allowed. The SDK signs the Ed25519 token locally: no request to purpleUMe. `lib/` is imported by routes only, so `@purpleume/server` and the secret stay out of the browser bundle; `ci.sh` checks it.
5. **Joining.** In `useEffect`, the island calls `Room.connect(token, { getToken })`, so the SDK asks the route again when it reconnects. It publishes the camera and the microphone, adds a tile for each video track it receives and removes it when the participant leaves. Leaving the page disconnects. The room starts when the first person joins and ends when the last one leaves.

## Before you go live

- **Who gets a token.** Replace the passcode with your own sign-in, and decide which rooms each person may enter from your own data instead of the room typed in the form.
- **The secret.** It belongs in the environment of the service only: never in an island, a URL, a log or the image. The session cookie's HMAC key is derived from it here; give your sessions their own secret in your application.
- **Rate limits.** Put a rate limit on `/session` and `/api/token` in front of the server, and set a spending limit in the purpleUMe dashboard.
- **1080p.** To give a room 1080p, add `maxResolution: '1080p'` to `mint` in `lib/token.ts`. It needs the Business plan; Free and Pro projects refuse those tokens.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)` | Put the complete secret in `.env` (or the service's variables) and restart |
| `Set ROOM_PASSCODE to at least 12 characters` | Choose a longer passcode |
| `Wrong passcode` above the form | The passcode is not `ROOM_PASSCODE` |
| The room page goes back to the form | The session cookie is missing, older than 8 hours or for another room: sign in again |
| `Module not found ... _fresh/server.js` at `deno task start` | Run `deno task build` first |
| The page says `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bash ci.sh
```

installs the packages from `deno.lock`, checks the formatting, the lint rules and the types, and runs `deno task test`: a sealed session opening with the same secret only, a changed or expired cookie refused, the token's claims (room, identity, name, ttl, grants) from the session, and the messages for missing settings. Then it builds the app, checks that the browser bundle has no server code in it, starts the build with a made-up API key secret and checks the routes with curl: `/healthz`, the form, a token and the room page refused without a session, a wrong passcode, the sign-in redirect, the room page, a form post to `/api/token` refused, and a token for the session's room whatever the body says.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
