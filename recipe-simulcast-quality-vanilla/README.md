# Pick the simulcast layer each viewer receives, in plain JavaScript

A call page that makes simulcast visible. Each camera is sent as up to three layers (quarter, half and full resolution). Every remote tile has a menu (`auto`, `high`, `medium`, `low`) that caps the layer the server forwards to this viewer, and an overlay that says what actually arrives: the frame size, which layer that is, and whether the video is paused because the viewer's connection cannot carry it. The token sets the room's ceiling with `maxResolution`. One HTML file with no build step, a small module that reads the layers, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-simulcast-quality-vanilla&project-name=recipe-simulcast-quality-vanilla&repository-name=recipe-simulcast-quality-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, the quality menu and the overlay on each remote tile, and a panel with the layers you send and the room's bitrates |
| [`public/layers.js`](public/layers.js) | Which layer a received frame height is, the overlay's colour and text, the publisher's layers as text |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `maxResolution: '720p'` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-simulcast-quality-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `PURPLEUME_API_SECRET` in `.env`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private) and join the same room. The panel shows the layers you send, for example `q 320×180, h 640×360, f 1280×720`. Pick `low` on the other person's tile: within a second the overlay turns amber and reads `320×180 · quarter layer`. Back on `auto`, it returns to the full layer. To see the server choose by itself, throttle one window in the browser's developer tools (Network > Slow 4G).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-simulcast-quality-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The ceiling.** The token says `maxResolution: '720p'`. It sets the room's class, its bitrate caps and the price of its minutes; the first participant fixes it for the room. `1080p` needs the Business plan: a Free or Pro project asking for it is refused at `Room.connect` with `forbidden` and reason `plan_resolution_limit`.
2. **The layers.** `publishCamera()` sends simulcast by default: three layers when the capture's shorter side is at least 540 pixels, two from 270, one below. `publication.layers` lists what was sent, on your own publication and on remote ones.
3. **Picking a layer per viewer.** The menu calls `publication.setQuality('low' | 'medium' | 'high' | 'auto')` on the remote publication. The server forwards the smaller of what was asked and what the viewer's downlink allows; the change takes effect at the next keyframe, without renegotiation, and is remembered across reconnects.
4. **What arrives.** The frame size is read from the `<video>` element (`videoWidth`, `videoHeight`, the `resize` event), never assumed. `layerOf` matches the height to the nearest entry of `publication.layers`; the overlay is green on the top layer and amber on a lower one.
5. **Paused.** When a viewer's connection cannot carry a video at all, the server pauses it and keeps the subscription: `trackPaused` and `trackResumed` fire and `publication.paused` is true. The tile turns grey and dims instead of showing a frozen frame.
6. **The panel.** Every two seconds, `room.getStats()` gives the total bitrate up and down and the round trip, next to the layers you send.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may join.** `api/token.js` gives a token to anyone who opens the page. In your application, check who is signed in, decide whether they may enter the room, and take the identity from your user id.
- **The ceiling per room.** Choose `maxResolution` from the kind of room in `api/token.js` (talking heads rarely need more than 720p), and give every token of a room the same value.
- **Let the layout decide.** In a grid of many tiles, `Room.connect(token, { adaptiveStream: true })` requests `low` for small or hidden tiles by itself; your menu value stays the upper bound.
- **Priority.** With one large speaker and thumbnails, `publication.setPriority(10)` on the speaker gives it bandwidth first.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `forbidden` with `plan_resolution_limit` after changing `MAX_RESOLUTION` | 1080p needs the Business plan; go back to `720p` |
| `You send: one encoding (no simulcast)` | The camera captures less than 270 pixels on its shorter side, or the browser cannot send simulcast |
| The overlay stays on the full layer after picking `low` | It changes at the next keyframe, usually within a second; a publisher with a single encoding has nothing lower to send |
| The tile is grey and says **Paused** | Your connection cannot carry that video now; audio keeps flowing. Run the [network test](https://purpleume.com/network-test/) |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |

## Test

```sh
npm test
```

runs the tests of the layer module (nearest layer for a received height, single encoding, overlay colour and text, the publisher's layers, bitrates), of the token function (grants, `maxResolution`, seats, room and name checks, the request limit) and of `server.mjs`. No request goes to purpleUMe.

More: [simulcast and bandwidth](https://purpleume.com/docs/simulcast/), [server SDKs](https://purpleume.com/docs/server-sdks/).
