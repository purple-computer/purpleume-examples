# React recipe: reconnecting, reconnected and a fresh token

A Vite + React call that shows what happens while the SDK reconnects: a banner with the attempt number, the tiles dimmed, a line when the call is back (resumed, or joined again as a new session), a note when the device itself is offline, and an end screen with the right next step when it is over for good. Tokens last two minutes, and `getToken` on `RoomProvider` fetches a new one for the same person whenever a reconnect needs it. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-reconnection-react&project-name=recipe-reconnection-react&repository-name=recipe-reconnection-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/ConnectionBanner.tsx`](src/ConnectionBanner.tsx) | Listens to `reconnecting` and `reconnected` with `useRoomEvent`, shows the banner, and notes when the browser is offline |
| [`src/connection.ts`](src/connection.ts) | The words: the banner for each attempt, the line after `reconnected`, the end screen for each `disconnected` reason, and the log |
| [`src/session.ts`](src/session.ts) | `tokenSource()`: the first token once, then a fresh one for the same seat |
| [`src/App.tsx`](src/App.tsx) | `RoomProvider` with `getToken` and the `reconnect` options, the end screen and **Rejoin** |
| [`src/Call.tsx`](src/Call.tsx) | The tiles (dimmed while reconnecting) and the connection log |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a two-minute token, and gives a page that shows its seat a token for the same identity |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-reconnection-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. Turn the Wi-Fi off for a few seconds and on again, or pull the network cable, and watch the banner and the log. Wait more than two minutes and do it again: the log shows `getToken` fetching a fresh token.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-reconnection-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **A short token and `getToken`.** The token is valid for two minutes, which is enough to join. A token is checked when someone joins, and a reconnect is a join: once the first token has expired, the SDK calls the `getToken` of `RoomProvider` and uses what it returns. `tokenSource()` hands out the first token once and afterwards posts the room and the seat to `/api/token`.
2. **The same person.** The seat came with the first token: the identity and an HMAC of it and the room, which only the server can make. The server answers with a token for that identity, so a reconnect cannot become somebody else, and nobody can ask for another person's identity.
3. **While the SDK retries.** `reconnecting` fires once per attempt with `attempt` and `delayMs`; the banner says "Connection lost. Reconnecting, attempt 2 (after 480 ms)..." and the tiles are dimmed, because their pictures may be frozen. The SDK first tries to resume the session (the server keeps it for 60 seconds), with backoff from 300 ms up to 5 s between attempts; the `reconnect` option in `App.tsx` writes these defaults out to show where to tune them.
4. **Back.** `reconnected` fires with `resumed`. `true`: the same session, participant and track ids unchanged; the others saw nothing. `false`: the SDK joined again as a new session, republished your camera and microphone and restored your subscriptions; the others saw you leave and come back. Either way the room object, the hooks and the tiles stay; nothing in `Call` has to publish again.
5. **Offline.** The browser's `offline` and `online` events add a line that the device itself has no network, which tells a dead Wi-Fi apart from a problem further away.
6. **When it is over.** `onDisconnected` gets the final reason, and `endScreen()` picks the words: `reconnect_failed` offers **Rejoin** and the network test, `unauthorized` asks to sign in again, `kicked`, `room_closed` and `replaced` explain and offer no Rejoin. **Rejoin** mounts a new `RoomProvider` (a new `key`), which calls `getToken` and comes back with the same identity.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id. Then `getToken` can rely on the session and the seat is not needed.
- **Make `getToken` cheap.** In a long call it runs after every reconnect that comes after the token's expiry. Keep the endpoint fast and do not count it against a strict per-user limit.
- **How long to keep trying.** With `maxAttempts` unset the SDK makes 10 attempts and then keeps trying until about two minutes after the drop, so a longer outage still comes back as a new session. Set `reconnect: { maxAttempts }` to give up sooner, or `reconnect: false` to handle it yourself.
- **Bans and short tokens.** A participant removed with `ban: true` cannot come back until the tokens issued for that identity have expired; two-minute tokens keep that wait short.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| **Your access to this call has ended** after a drop | `getToken` failed: check that `/api/token` answers and accepts the seat |
| `seat: not for this room` | The page asked for a token for another room with its seat. Reload the page and join again |
| The banner keeps counting attempts | The network is still down, or UDP and TCP to purpleUMe are blocked; run the [network test](https://purpleume.com/network-test/) |
| **You joined from somewhere else** | The same identity joined in another window or device; only one connection per identity stays |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the two-minute lifetime, grants, seats, the request limit), of the words (the banner, resumed or not, Rejoin only where joining again can work, the log), of the banner component (each attempt, back online and its timeout, offline), and of `tokenSource` (the first token once, then a fresh one for the same seat). No request goes to purpleUMe.

More: [reconnection and tokens](https://purpleume.com/docs/reconnection/), [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
