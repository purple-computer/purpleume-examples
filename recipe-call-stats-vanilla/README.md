# A connection stats panel for a plain JavaScript video call

A call page with a hidden panel for support: round trip, packet loss, bitrates up and down, the network path, the node, the SDK's quality summary, your camera's capture size and the size of the video you receive, with a two-minute round-trip sparkline and a **Copy report** button. Ordinary users never see it; it opens with Ctrl+Shift+D or `?debug=1`. One HTML file with no build step, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-stats-vanilla&project-name=recipe-call-stats-vanilla&repository-name=recipe-call-stats-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room; `openPanel()`, `poll()` and `render()` build the panel, call `room.getStats()` once a second and draw it; `copyReport()` |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-stats-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private) and join the same room in both. In one, press Ctrl+Shift+D. Leave in the other and watch **Receiving** fall.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-call-stats-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Hidden until asked for.** Ctrl+Shift+D, or `?debug=1` in the address, calls `openPanel()`, which builds the panel's elements. Before that, none of it exists and nothing is polled.
2. **One summary a second.** While the panel is open, `poll()` calls `room.getStats()`. It returns `rttMs`, `packetLoss` (0 to 1, the worse of sending and receiving), `bitrateUp` and `bitrateDown` in bits per second, `connectionType` (`udp`, `tcp` or `relay`) and a `timestamp`. The SDK has already turned the browser's cumulative counters into rates, so the page only displays them. `getStats()` needs a connected room; while reconnecting, the panel keeps its last values.
3. **Next to the numbers.** `room.connectionInfo` says which node the call went through (an edge, a core or the region's own URL). The `connectionQuality` event for your own participant gives the SDK's summary (`excellent`, `good`, `poor`, `lost`). Your camera's capture size and frame rate come from `track.mediaStreamTrack.getSettings()`; the size of each video you receive comes from its element's `videoWidth` and `videoHeight`, which is the simulcast layer the server forwards.
4. **History and thresholds.** The last 120 samples are kept, and the round trip is drawn as a sparkline on a small canvas. A row turns red when packet loss passes 3 % or the round trip 300 ms, and the panel shows since when. `reconnected` clears the history, since rates from before the reconnect would mislead.
5. **Copy report.** The button writes JSON to the clipboard: the room name and session id, the connection info, the browser's user agent, the SDK quality and the samples. No media and no participant names.
6. **Closing.** Ctrl+Shift+D again, **Close**, or leaving the call stops the timer and removes the panel.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `stats-<room>` that allows the camera and the microphone and nothing else, with a "seat" for reconnecting as the same identity.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **Reports are user data.** A report holds the room name and the user's browser. Treat it like any support attachment.
- **Reading the numbers.** Loss on a weak uplink, a high round trip behind a VPN, or `relay` on a network that blocks UDP each point somewhere different; when the user's own network looks at fault, send them to the [network test](https://purpleume.com/network-test/), which measures without joining a call.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera, the microphone and the clipboard only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Ctrl+Shift+D does nothing | The panel opens only after joining. Some browsers or extensions take the shortcut; use `?debug=1` instead |
| `-` for round trip and loss | The first measurement takes a second or two after joining |
| `Copy failed: the browser blocked the clipboard` | Allow clipboard access for the site, or use `https://` |
| Path shows `relay` | The network blocks direct UDP and media goes through a relay; expect a higher round trip |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: the identity and grants in the token, seats, the room and name checks, and the request limit. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/#stats), [server SDKs](https://purpleume.com/docs/server-sdks/).
