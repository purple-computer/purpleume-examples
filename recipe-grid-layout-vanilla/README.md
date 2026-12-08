# A responsive video grid in plain JavaScript

A grid that fits one person or many: it picks the column count that makes the tiles largest in the window, keeps you first and everyone else in the order they came, shows initials when someone has no video, and splits large rooms into pages whose hidden video is not received at all. One HTML page with the browser SDK from a CDN, and a small token function.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. A grid of more people uses more minutes: each participant counts. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-grid-layout-vanilla&project-name=recipe-grid-layout-vanilla&repository-name=recipe-grid-layout-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/layout.js`](public/layout.js) | The arithmetic: the best column count for a box, pages, the page size from `?per=`, initials |
| [`public/index.html`](public/index.html) | The page: a tile per participant, CSS Grid sized by `layout.js`, placeholders, pages, and receiving video only for the page on screen |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-grid-layout-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in three or four windows, type a name in each and click **Join**. Resize a window and watch the columns change. Open http://localhost:3000/?per=2 in one more window to see pages of two tiles. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-grid-layout-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **A tile per participant.** The page creates a tile for you and for everyone in `room.remoteParticipants` right after `Room.connect`, and on each `participantJoined`; `participantLeft` removes it. Tiles exist before any video arrives, so someone without a camera still has a place. One `Map` from identity to tile holds the state; tiles are never looked up with selectors.
2. **The order.** Each tile gets a sequence number when it is created: you are first, everyone else in the order they came. The number never changes, so tiles do not jump when somebody leaves.
3. **The layout.** `bestGrid(count, width, height)` tries every column count and keeps the one with the largest 16:9 tile that fits the box. The page sets `grid-template-columns: repeat(n, <width>px)` and the row height. A `ResizeObserver` on the grid runs it again when the window changes, and so does every added or removed tile.
4. **Video and placeholders.** On `trackSubscribed`, `track.attach()` returns a `<video>` that goes into the tile. The tile shows the initials instead until video arrives, while the camera is muted (`trackMuted`), and while the server holds the track back for bandwidth (`trackPaused` / `trackResumed`). Your own video is mirrored, as people expect of themselves.
5. **The right quality.** The page connects with `adaptiveStream: true`. The SDK watches the size of each video element and asks for the simulcast layer that fits it: small tiles get a low layer, a single large tile the full one.
6. **Pages.** Above the page size (9, or `?per=` from 1 to 25), only one page of tiles is shown. For people on other pages the page calls `unsubscribe()` on their camera publication, so their video is not received at all; their audio still is. Changing pages calls `subscribe()` again.
7. **After a reconnect.** The SDK catches up with the room by itself. On `reconnected` the page drops tiles of people who are gone and adds tiles for people who came meanwhile.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Phones.** Decoding many videos at once is heavy for a mid-range phone. Use a smaller page size on small screens, for example `perPageFrom(location.search, matchMedia('(max-width: 600px)').matches ? 4 : 9)`.
- **Room size.** A Free project allows 10 participants per room, Pro 25 and Business 100. Plan the page size and the layout for the plan you are on.
- **Speaker view.** This grid gives everyone the same size. For a speaker view, give one tile its own area and pass a smaller box to `bestGrid` for the rest.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| A tile shows initials and never video | That person's camera is off or muted, or the server is holding the video back for bandwidth. Check their camera, then run the [network test](https://purpleume.com/network-test/) |
| Video stays blurry in a large tile | The layer is chosen from the element size; it moves up at the next keyframe. On a weak downlink the server keeps a lower layer |
| `limit_exceeded` at Join | The room is full for your plan |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, grants, seats, the request limit) and of the layout (column counts for wide, tall and crowded boxes, tiles that always fit, pages, `?per=`, initials). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [simulcast](https://purpleume.com/docs/simulcast/), [server SDKs](https://purpleume.com/docs/server-sdks/).
