# A small video call page in Preact

One page that people open from a link, such as a support call or a quick check-in: `https://your-site/?room=support-42`. They type their name and join. Preact and `@preact/signals` keep the page light, the name screen measures the round trip to purpleUMe with the SDK's small `rtt` entry point, and the full SDK downloads only when the visitor presses **Join**. The token function calls the REST API (`POST /v1/tokens`) with `fetch`, so it needs no SDK and runs on edge runtimes too.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=preact&project-name=preact&repository-name=preact&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page into static files and `api/token.ts` runs as a function.

| File | What it does |
| --- | --- |
| [`src/App.tsx`](src/App.tsx) | The name screen: the room from the link, the name, and the network check with `listRegions` and `measureRtt` |
| [`src/Call.tsx`](src/Call.tsx) | The call view, loaded on **Join**: imports `@purpleume/rtc`, connects, publishes, one-to-one or grid layout, **Play sound** when the browser blocks it |
| [`src/helpers.ts`](src/helpers.ts) | The layout by number of people, the room from the link, the network line and the error messages |
| [`api/token.ts`](api/token.ts) | `POST /api/token`: checks the room and the name, limits requests per IP address, and asks `POST /v1/tokens` for a token |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same token function, and the page (Vite in development, `dist/` after a build) |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built page, and the Render Blueprint |

## Run it

You need Node.js 22.18 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/preact
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/?room=check-in in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run dev` starts `server/index.ts`, which runs Vite inside itself, so the page and `/api/token` share one origin with hot reload and no proxy. `npm run build` writes the page to `dist/`, and `npm start` serves it as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `preact/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The link.** The room comes from `?room=` in the link and fills the form; the visitor types a name. The room is a name, not a credential: the token function decides who gets in.
2. **The network check.** While the visitor types, `listRegions` lists the edges of the region and `measureRtt` times a few round trips to each. The page shows the best one, for example `Round trip to Tokyo, JP: 9 ms (good for a call).` Both come from `@purpleume/rtc/rtt`, a few kB, not the whole SDK.
3. **Loading on Join.** **Join** runs `import('./Call.tsx')`, and `Call.tsx` runs `import('@purpleume/rtc')`. The name screen is about 13 kB gzipped; the SDK comes after.
4. **The token.** `Call` posts the room and the name to `/api/token`. The function makes a new identity (`guest-<uuid>`), calls `POST /v1/tokens` with the API key as Bearer for the room `preact-<room>` with the camera and the microphone and nothing else, and returns only the token. The secret stays on the server.
5. **Signals.** The status, the tiles and the mute states are signals. Each toggle button reads its own signal, so a click re-renders that button only, and text such as the network line updates in place.
6. **The layout.** Up to two people, the other person fills the stage and you sit in a corner; with more, a grid.
7. **Blocked sound.** When the browser refuses to play the other person's sound before a tap (mobile Safari does), the room emits `playbackBlocked`, and the page shows **Play sound**, which calls `room.resumePlayback()` straight from the click.
8. **Reconnecting.** The function also returns a "seat": the identity with an HMAC of it and the room (Web Crypto). When the SDK needs a new token, `getToken` sends the seat back and gets a token for the same identity.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the link, for any room name, within the request limit. Put a signed invite in your links or check your sign-in in `api/token.ts`, and refuse room names your links do not use.
- **Edge runtimes.** `api/token.ts` uses only `fetch`, Web Crypto and `Response`, and reads the secret from `process.env`. On a runtime without `process.env` (Cloudflare Workers without Node compatibility), read it from the platform's own binding instead.
- **The request limit.** The limit is counted in memory, per instance, so it slows a script down but does not stop one. Add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Keep it in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `The API key was refused` | `POST /v1/tokens` answered 401: check that the secret is complete and that the key has not been revoked |
| `purpleUMe did not issue a token (...)` | The code in brackets is the API's; the server log has its message |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name in the link |
| `Could not reach purpleUMe from this network` | A firewall or proxy blocks the API; run the [network test](https://purpleume.com/network-test/) |
| **Play sound** appears | Tap it: the browser wants a gesture before it plays sound |
| `Allow the camera and microphone` | Allow them for the site in the browser |

## Test

```sh
npm test
```

runs the tests of the token function, with `fetch` replaced so that nothing is sent: the body and the Bearer header of `POST /v1/tokens`, the identity and the grants, seats, refusals from the API (and that the secret is never echoed), the room and name checks and the request limit. It also tests the layout, the room from the link and the network line. `npm run typecheck` runs `tsc`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/).
