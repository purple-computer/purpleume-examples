# A video call with the Next.js Pages Router

For an existing Next.js app that still uses the `pages` directory. A room page under `pages/room/[id].tsx` sends signed-out visitors to the sign-in page from `getServerSideProps`, an API route under `pages/api` mints the purpleUMe token, and the call component loads in the browser only, through `next/dynamic` with `ssr: false`. A webhook route with the body parser turned off records when calls start and finish. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=nextjs-pages-router&project-name=nextjs-pages-router&repository-name=nextjs-pages-router&env=PURPLEUME_API_SECRET,ROOM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20signing%20in&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret and the passcode people sign in with.

| File | What it does |
| --- | --- |
| [`pages/api/token.ts`](pages/api/token.ts) | `POST /api/token`: reads the session, checks the room, and mints a token with the user's id as the identity |
| [`pages/room/[id].tsx`](pages/room/[id].tsx) | The room page: `getServerSideProps` checks the room id and redirects signed-out visitors; the call is imported with `next/dynamic` and `ssr: false` |
| [`components/Call.tsx`](components/Call.tsx) | The call: connects in `useEffect`, disconnects in its cleanup, shows a tile per person with **Mute** and **Leave** |
| [`pages/api/webhooks/purpleume.ts`](pages/api/webhooks/purpleume.ts), [`lib/webhook.ts`](lib/webhook.ts) | `POST /api/webhooks/purpleume` with `bodyParser: false`: reads the raw body, verifies the signature, records `room.started` and `room.finished` once per event id |
| [`pages/history.tsx`](pages/history.tsx), [`lib/history.ts`](lib/history.ts) | The call history from those webhooks |
| [`pages/index.tsx`](pages/index.tsx), [`pages/api/login.ts`](pages/api/login.ts), [`lib/session.ts`](lib/session.ts) | A stand-in for your sign-in: a name, `ROOM_PASSCODE`, and a signed httpOnly cookie |
| [`next.config.mjs`](next.config.mjs), [`pages/api/healthz.ts`](pages/api/healthz.ts) | `GET /healthz` for the host's health check |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/nextjs-pages-router
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `ROOM_PASSCODE`. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/room/lobby in a normal window and in a private window. Each is sent to the sign-in page; type a name and the passcode, and you are back in the room. Use headphones or mute the speakers, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `nextjs-pages-router/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Sign-in.** `POST /api/login` checks the name and `ROOM_PASSCODE`, makes an identity (`user-<uuid>`) once, and sets an httpOnly cookie with the id, the name and an expiry, signed with an HMAC key derived from the API key secret. A cookie that was edited is ignored, so nobody can become another user by changing it.
2. **The room page.** `pages/room/[id].tsx` exports `getServerSideProps`: an id that is not 3 to 40 lowercase letters, digits or dashes answers 404, and a visitor without a session is redirected to `/?next=/room/<id>`. The page renders on the server like any other.
3. **The call only in the browser.** The page imports `components/Call.tsx` with `dynamic(() => import(...), { ssr: false })`, so `@purpleume/rtc` never runs during server rendering. The component calls `Room.connect(token, { getToken })` in `useEffect`, publishes the camera and the microphone, and disconnects in the effect's cleanup.
4. **The token route.** `POST /api/token` answers 405 for other methods, 401 without a session and 400 for a bad room. It takes only the room from the body; the identity and the name come from the cookie. The token is signed locally with `AccessToken.mint` (ttl 10 minutes, camera and microphone only, no messages). The SDK calls the same route through `getToken` when it reconnects.
5. **Leaving.** **Leave** is a `next/link`. Client-side navigation keeps the app running, so it is the effect's cleanup that leaves the room and turns the camera off; the room ends when the last person leaves.
6. **The webhook route.** `pages/api/webhooks/purpleume.ts` exports `config = { api: { bodyParser: false } }` and reads the body with `readRawBody` from `@purpleume/server`. `verifyWebhookRequest` checks the signature on those exact bytes. Each event id is handled once; `room.started` and `room.finished` (with the duration and the most people at once) become a row on `/history`.

## Webhooks

1. Deploy the app (or open a tunnel to port 3000 that forwards only `/api/webhooks/purpleume`). The address must be public and start with `https://`.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume`, for the events `room.started` and `room.finished`.
3. Put its signing secret (`whsec_...`) in `.env.local` (or the project's environment variables) as `PURPLEUME_WEBHOOK_SECRET` and restart. Calls appear on **Call history**.

## Before you go live

- **Your sign-in.** Replace `lib/session.ts`, `pages/api/login.ts` and the passcode with NextAuth or your own sessions, and check in `pages/api/token.ts` that the user may enter this room.
- **The history.** It lives in the server's memory. On Vercel each function instance has its own memory and loses it, so store the events in your database (a unique index on the event id keeps them once).
- **Body parser.** Keep `bodyParser: false` on the webhook route and on no other route. With the parser on, the body arrives as an object and the signature cannot be checked.
- **The runtime.** Keep the API routes on the Node.js runtime, which is the default. `@purpleume/server` uses `node:crypto`.
- **The secret.** Do not give it a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.
- **Rate limits.** Add your platform's rate limiting in front of `/api/login` and `/api/token`, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set ROOM_PASSCODE to at least 12 characters` | Set `ROOM_PASSCODE` the same way |
| `wrong passcode` | Type `ROOM_PASSCODE` exactly |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The room page shows 404 | The room id must be 3 to 40 lowercase letters, digits or dashes |
| `Left the room: replaced` | The same person joined in another tab. Use a private window for the second person |
| **Call history** stays empty | Check the webhook endpoint's address and events, and `PURPLEUME_WEBHOOK_SECRET`; a wrong secret answers 400 in the server's log |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the API routes with a made-up secret: the sign-in, the session and the room check of the token route, the identity and grants in the token, an edited cookie, the redirect of the room page, and the webhook route with signed deliveries (a wrong signature, an edited body, a repeated event). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
