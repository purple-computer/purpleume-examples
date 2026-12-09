# Connection quality per participant, in plain JavaScript

A call page that answers "is it me or them?". Before joining, it measures the round trip to the nearest purpleUMe edge and says whether it is good for calls. In the call, every tile has three signal bars from the SDK's `connectionQuality` event, with a tooltip that says whose link is weak; your own bars sit in the toolbar. Your view gets a **Reconnecting** overlay while the SDK restores a dropped connection, and after 20 seconds of poor quality the page offers to turn your camera off so your voice keeps going. One HTML file with no build step, a small module, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-connection-quality-vanilla&project-name=recipe-connection-quality-vanilla&repository-name=recipe-connection-quality-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: the round-trip check, the call, the bars on every tile and in the toolbar, the reconnecting overlay and the camera suggestion |
| [`public/quality.js`](public/quality.js) | Bars and tooltips for each quality, the round-trip verdict, the 20-second watch on your own poor quality, the nearest edge from the measurements |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token that allows the camera and the microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-connection-quality-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `PURPLEUME_API_SECRET` in `.env`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private) and join the same room. To see the bars drop, throttle one window in the browser's developer tools (Network > Slow 4G); to see the overlay, set that window to **Offline** for a few seconds and back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-connection-quality-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Before joining.** `listRegions()` returns the `global` region with its edges; the page runs `measureRtt({ pingUrl }, { samples: 3 })` on each and keeps the lowest median, the edge the SDK would most likely join. Both calls need no token and are not billed. Under 100 ms is good, under 250 ms fair, above that poor; joining stays possible either way.
2. **Bars for everyone.** One `connectionQuality` handler covers every participant: the event says whose quality changed (`excellent`, `good`, `poor` or `lost`). The page sets `data-quality` on that participant's bars and CSS lights one to three of them. New tiles start from `participant.connectionQuality`.
3. **Whose link.** The tooltip on someone else's poor bars says their link is the weak one, not yours; your own poor bars name the usual causes (weak Wi-Fi, a busy upload, a VPN).
4. **Staying poor.** `poorWatch` counts how long your own quality has been `poor` or `lost`. After 20 seconds it shows the suggestion once; **Turn camera off** calls `unpublish('camera')` and the microphone stays on. **Camera on** publishes it again.
5. **Reconnecting.** `Room.connect(token, { getToken })` lets the SDK fetch a fresh token when it reconnects. `reconnecting` puts the overlay on your own tile with the attempt number, `reconnected` removes it, and `disconnected` brings back the form with **Rejoin**.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may join.** `api/token.js` gives a token to anyone who opens the page. In your application, check who is signed in, decide whether they may enter the room, and take the identity from your user id.
- **Advice, not a gate.** The round trip before joining is a snapshot; networks change during a call. Keep the in-call bars as the source of truth.
- **More detail.** `room.getStats()` gives your round trip, packet loss and bitrates when you want numbers next to the bars; the [network test](https://purpleume.com/network-test/) is a page to send people whose quality stays poor.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Could not measure the round trip` | A firewall or an extension blocks the measurement; you can still join |
| The bars stay at two | Quality reads `good` until the first measurement; they change within a few seconds of media flowing |
| The overlay does not go away | The SDK keeps trying for about two minutes, then `disconnected` shows **Rejoin** |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the quality module (bars, tooltips, round-trip verdicts, the 20-second watch once per spell, the nearest edge with failed measurements skipped), of the token function (grants, seats, room and name checks, the request limit) and of `server.mjs`. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/#measuring-round-trip-without-joining), [reconnection](https://purpleume.com/docs/reconnection/).
