# List regions and measure the round trip before joining, in plain JavaScript

When someone says a call feels slow, the first question is how far their network is from the nearest media server. This page answers it before they join: it lists the regions with `listRegions`, measures the round trip from the browser to each connection point (edge) and each core with `measureRtt`, and shows a table with the median, the quickest sample, the spread and a word for each. After **Join**, it marks the row the call actually went through (`room.connectionInfo`) and adds the round trip inside the call from `room.getStats()`. One HTML file with no build step, a small module with the logic, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. Measuring is not billed. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-regions-rtt&project-name=recipe-regions-rtt&repository-name=recipe-regions-rtt&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/regions.js`](public/regions.js) | `endpointsOf` (what to measure from `listRegions`), `rank` and `likelyChoice`, `describeRtt` (the words), `connectionLine` (where the call went), `eachLimited` |
| [`public/index.html`](public/index.html) | The page: `measure()` lists and measures, the table, then the call and where it went |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-regions-rtt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000. The table fills in within a few seconds, closest first, and the line under it names the connection point the SDK will most likely pick. Type a name and click **Join** in two windows (one of them private): the row the call went through turns blue, and the status line says, for example, **Connected through Tokyo, JP (edge), 7 ms when chosen. Round trip in the call: 8 ms (udp).** Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-regions-rtt/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The regions.** `listRegions()` needs no token or API key. During the beta it returns one region, `global`, with its connection points in `edges` (Los Angeles, Tokyo, London and others, each with a `pingUrl`) and its two cores, Fremont and Amsterdam, in `cores`. `endpointsOf` keeps the edges and the cores whose `status` is `available` or `degraded`.
2. **The round trip.** `measureRtt({ pingUrl })` sends one warm-up request (DNS, TCP, TLS), then times five requests on the kept-alive connection. It returns `rttMs` (the median, what a typical request sees), `minMs` (the quickest, the path itself) and `jitterMs` (the spread). The page runs four measurements at a time with `eachLimited` and redraws the table as each one comes back.
3. **The words.** `describeRtt` says **good** below 80 ms, **fair** up to 200 ms and **far** above, and adds **unsteady** when the spread is wide next to a small minimum: that is Wi-Fi or a mobile network, not distance. The thresholds are this page's choice.
4. **The likely choice.** With `edge: 'auto'` (the default of `Room.connect`), the SDK measures the edges again, connects to the one with the lowest score (round trip plus load) and uses a core only when no edge answers. `likelyChoice` picks the edge with the lowest round trip, then the closest core; load is not in the public list, so it is the likely pick, not a promise.
5. **Where the call went.** After joining, `room.connectionInfo` says `via` (`edge`, `core` or `home`), the `edgeId` or `coreId`, and the round trip measured when it was chosen. `connectionLine` names it from the table, and the row is marked. A reconnect can move the call, so `reconnected` draws it again.
6. **The round trip in the call.** `room.getStats()` adds `rttMs` and `connectionType` (`udp`, `tcp` or `relay`) once media has flowed for a moment.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `regions-<room>` that allows the camera and the microphone, with a "seat" for reconnecting as the same identity. The token names the region `global`; the SDK finds the connection point by itself.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version. A page that only measures can load `dist/rtt.js` (the `@purpleume/rtc/rtt` entry point), which has none of the room code.

## Before you go live

- **Measure once, not all the time.** Measure when the person opens the page or asks for it. During the call, use `connectionQuality` and `getStats()` instead.
- **Distance is not a fault.** A person far from every connection point sees a higher round trip whatever their network. Word the result as distance, not as a problem with their connection, and keep **Join** enabled whatever it says.
- **Round trip is not everything.** Packet loss and upload bandwidth matter as much and change during the call. For a fuller check, point people at the [network test](https://purpleume.com/network-test/).
- **For support.** If you want the numbers next to a complaint, post the table to your server with the user id when they join, and keep it with the session.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Could not list the regions: connection_failed` | The page cannot reach `api.purpleume.com`; check the network, a proxy or a content blocker |
| Every row says **no answer** | Something blocks the connection points; try another network, or run the [network test](https://purpleume.com/network-test/) |
| The call went through another row than the one in bold | The SDK also weighs each edge's load, and measures again at join time |
| **Connected through the region's own address** | No edge or core answered at join time; the SDK used the last resort |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the logic (what is measured from a `listRegions` answer, the ranking and the likely choice, the words, the connection line, the measurements a few at a time), of the token function (the identity and grants in the token, seats, the room and name checks, the request limit), and of `server.mjs` started with a made-up secret (the page, `/healthz`, nothing else from the folder, refused requests). No request goes to purpleUMe.

More: [browser SDK: measuring round trip](https://purpleume.com/docs/web-sdk/), [regions](https://purpleume.com/docs/concepts/).
