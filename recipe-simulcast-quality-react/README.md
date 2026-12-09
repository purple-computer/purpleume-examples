# React recipe: pick the video layer each viewer receives

A Vite + React call where every remote tile has a **Quality** menu (auto, high, medium, low) and shows the frame size that actually arrives and which simulcast layer that is. An **Adaptive stream** switch lets the SDK choose from the size of each tile instead, and **Small tiles** shows it at work. Your own tile shows the layers you send. The room class (`maxResolution` in the token) is the ceiling of everything. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-simulcast-quality-react&project-name=recipe-simulcast-quality-react&repository-name=recipe-simulcast-quality-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/RemoteTile.tsx`](src/RemoteTile.tsx) | One remote camera: the menu calls `publication.setQuality()`, the `resize` event of the video gives the received size, and a paused track gets a note |
| [`src/quality.ts`](src/quality.ts) | The menu's choices, the text of the layers, the layer each choice allows at most, and the layer nearest to the received height |
| [`src/Call.tsx`](src/Call.tsx) | Publishes a 1280x720 camera (three layers), the **Adaptive stream** switch (`room.autoPrioritizeVisible()`), **Small tiles**, and your own tile with what you send |
| [`src/App.tsx`](src/App.tsx), [`src/session.ts`](src/session.ts) | The join form, `RoomProvider`, and the requests to `/api/token` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token with `maxResolution: '720p'` and returns the class to the page |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-simulcast-quality-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. In one window, set the other person's **Quality** to **Low** and watch "receiving" go from 1280x720 to 320x180 at the next keyframe; then turn on **Adaptive stream** and **Small tiles**. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-simulcast-quality-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The publisher sends layers.** `useCamera().start({ width: 1280, height: 720 })` publishes the camera with simulcast, which is on by default: a capture whose shorter side is 540 pixels or more goes out as three layers, `q` (quarter), `h` (half) and `f` (full), 270 to 539 pixels as two. `publication.layers` says what was sent, and your tile prints it.
2. **The room class is the ceiling.** `/api/token` signs every token with `maxResolution: '720p'`. The first participant fixes the class of the room, so all tokens of a room carry the same value. It sets the price of the minutes and the bitrate caps; `1080p` needs the Business plan and `2160p` the Enterprise plan.
3. **Each viewer caps what it receives.** The menu of a remote tile calls `setQuality('low' | 'medium' | 'high' | 'auto')` on that publication. The server forwards the smaller of that cap and what its estimate of this viewer's downlink allows, so another viewer of the same camera is not affected. The change needs no renegotiation, takes effect at the next keyframe, and is kept across reconnects.
4. **What arrives is the truth.** The tile reads `videoWidth` and `videoHeight` on the video's `resize` event and names the nearest layer. The cap line ("cap: layer q") is only what the menu allows; on a short downlink the received size is smaller.
5. **Adaptive stream.** With the switch on, `room.autoPrioritizeVisible()` watches the elements the tracks are attached to: a tile at most 240 physical pixels high gets `low`, up to 480 `medium`, larger tiles no cap, and tiles scrolled away `low` and the last share of bandwidth. **Small tiles** makes the tiles 90 pixels high, so the received size drops to the `q` layer; the menu still applies as an upper bound. Turning the switch off undoes its requests.
6. **Paused.** When the downlink cannot carry even the smallest layer, the server pauses the video and `paused` turns true; the tile says so instead of showing a frozen frame. Audio keeps flowing.

## Before you go live

- **Grids.** For many small tiles, turn on adaptive stream (or `RoomProvider options={{ adaptiveStream: true }}`) rather than leaving every tile on `auto`. A viewer that decodes ten 720p streams spends its CPU and battery on pixels it scales down.
- **One speaker, many thumbnails.** Give the main tile `high` and `setPriority(10)`, and the thumbnails `low`, so the speaker gets bandwidth first.
- **Do not size the layout from the layer.** The received size changes while a track plays; lay out with CSS and let the video scale.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `one encoding (no simulcast)` | The camera captured less than 270 pixels on the shorter side, or the browser cannot send simulcast; every viewer then gets the same picture |
| `2 layers` instead of 3 | The camera gave less than 540 pixels on the shorter side; `low` is then the half-size layer |
| **High** but the size stays small | The viewer's downlink cannot carry the full layer; run the [network test](https://purpleume.com/network-test/) |
| `forbidden` with a `1080p` class | Your plan does not allow it: keep `720p`, or move to Business |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the 720p class, grants, seats, the request limit), of the helpers (layer text, the cap of each quality with three and two layers, the nearest layer) and of the remote tile (the menu calls `setQuality` on its publication, the received size comes from `resize`, a paused track is explained). No request goes to purpleUMe.

More: [simulcast and bandwidth](https://purpleume.com/docs/simulcast/), [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
