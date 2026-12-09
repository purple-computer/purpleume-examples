# A video call island in an Astro site

An Astro site where the pages stay static HTML and one route, `/call/<room>`, holds a video call. The call is an island: [`src/components/Call.astro`](src/components/Call.astro) renders a plain HTML name form, and its `<script>` (bundled by Astro, run only in the browser) joins the room with the Web SDK. An API endpoint in the same project, [`src/pages/api/token.ts`](src/pages/api/token.ts), is rendered on demand and signs the connection token. The API key secret is declared with `astro:env` as a server secret, so it is read when the server runs and never put in a page.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=astro&project-name=astro&repository-name=astro&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. Vercel sets `VERCEL=1` while it builds, and [`astro.config.mjs`](astro.config.mjs) then uses the Vercel adapter: the home page is static, the token endpoint, the call page and `/healthz` are functions.

| File | What it does |
| --- | --- |
| [`src/pages/index.astro`](src/pages/index.astro) | A static page: pick a room, open its call page |
| [`src/pages/call/[room].astro`](src/pages/call/[room].astro) | Rendered on demand: checks the room in the URL and renders the call island |
| [`src/components/Call.astro`](src/components/Call.astro) | The island: the name form and the call's markup, and a `<script>` that starts the call |
| [`src/lib/call.ts`](src/lib/call.ts) | The browser code: fetches the token, `Room.connect`, publishes, renders tiles, mute and leave |
| [`src/pages/api/token.ts`](src/pages/api/token.ts), [`src/lib/token.ts`](src/lib/token.ts) | `POST /api/token` (`prerender = false`): checks the room and the name, limits requests per IP address, signs a token with `@purpleume/server` |
| [`src/pages/healthz.ts`](src/pages/healthz.ts) | `GET /healthz` for the platform's health check |
| [`astro.config.mjs`](astro.config.mjs) | The adapter (Vercel or Node) and the `astro:env` schema |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Node server (`@astrojs/node`, standalone) in a container, and the Render Blueprint |

## Run it

You need Node.js 22.23.4 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/astro
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the dev server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:4321/call/lobby in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` writes the static pages to `dist/client/` and the Node server to `dist/server/`; `npm start` runs it as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `astro/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Static by default.** Astro builds pages to HTML. The home page stays that way, with a few lines of script that only build the link. The token endpoint, `/call/[room]` and `/healthz` say `export const prerender = false`, so the adapter serves them on each request. Built ahead of time, the endpoint would run once during the build and hand everyone the same token.
2. **The island.** `Call.astro` renders the name form as plain HTML, so it shows before any script loads. Its `<script>` is bundled by Astro and runs only in the browser, so the SDK (which needs `getUserMedia` and WebRTC) never runs during the build or on the server. The room comes from the URL into a `data-room` attribute.
3. **The token.** On **Join**, the island posts the room and the name to `/api/token`. The endpoint reads `PURPLEUME_API_SECRET` from `astro:env/server`, makes a new identity (`guest-<uuid>`) and signs a token for the room `astro-<room>` that allows the camera and the microphone and nothing else.
4. **The call.** `Room.connect(token, { getToken })`, then `publishCamera` and `publishMicrophone`. On every participant and track event, the island updates one tile per identity and calls `track.attach(video)`, which does nothing when the element already shows that track.
5. **Reconnecting.** The endpoint also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token, `getToken` sends the seat back and gets a token for the same identity.
6. **Leaving.** **Leave** and `pagehide` call `room.disconnect()`. The site does not use view transitions; if yours does, a navigation keeps the page and its room alive, so mark the links of the call page with `data-astro-reload` (as the "Another room" link is) or disconnect in `astro:before-swap`.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens a call page, for any room name, within the request limit. Check the session cookie or an invite code in `src/lib/token.ts`, decide whether this visitor may enter this room, and take the identity from your user id.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** The endpoint uses Astro's `clientAddress`. Behind a proxy (Render's), that is the proxy; with `TRUST_PROXY=true` (set by `render.yaml`) it takes the first entry of `X-Forwarded-For` instead. Set it only behind a proxy that writes that header itself.
- **The secret.** Keep it in the server's environment, and do not give it a name that starts with `PUBLIC_`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `Room names are 3 to 40 lowercase letters, digits or dashes.` (404) | Change the room in the URL |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| The endpoint answers the same token every time | It was prerendered: check `export const prerender = false` and that an adapter is set |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token logic in `src/lib/token.ts`: the room and name checks, the identity and grants in the token, seats, the missing secret and the request limit. No request goes to purpleUMe. `npm run typecheck` runs `astro check`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
