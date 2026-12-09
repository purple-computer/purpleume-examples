# React recipe: responsive video grid

A Vite + React call whose grid fits any number of people: every participant gets a tile, camera or not, the column count is chosen for the largest 16:9 tiles that fit the window, screen shares go above the grid, and past nine people the grid shows one page at a time and stops receiving the cameras of the other pages. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-grid-layout-react&project-name=recipe-grid-layout-react&repository-name=recipe-grid-layout-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/Grid.tsx`](src/Grid.tsx) | The grid: a tile per participant from `useParticipants()`, screen shares from `useTracks`, pages, and `subscribe` / `unsubscribe` of the cameras on and off the page |
| [`src/useGridLayout.ts`](src/useGridLayout.ts) | Measures the box with a `ResizeObserver` and picks the layout |
| [`src/layout.ts`](src/layout.ts) | The arithmetic: `bestGrid`, `pageOf`, the page size from `?per=`, initials |
| [`src/Call.tsx`](src/Call.tsx), [`src/App.tsx`](src/App.tsx) | The controls, the join form, and `RoomProvider` with `adaptiveStream: true` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token for camera and microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-grid-layout-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a few windows and join the same room from each; resize a window and the tiles follow. To see the pages with three people, open one window as http://localhost:3000/?per=2. Use headphones or mute the speakers, or the windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-grid-layout-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **A tile per participant.** The grid maps over `useParticipants()`, not over the video tracks, so someone without a camera still has a place, with their initials. You come first, everyone else in the order they came, keyed by identity, so tiles do not jump when somebody leaves.
2. **The layout.** `useGridLayout` measures the grid's box with a `ResizeObserver`. `bestGrid(count, width, height)` tries every column count and keeps the one with the largest 16:9 tile that fits; the grid gets `grid-template-columns: repeat(n, <width>px)` and the row height.
3. **Video and placeholders.** A tile shows `VideoTrack` while the camera has a picture, and the initials when the camera is off, muted, or held back by the server because the downlink cannot carry it (`paused`, shown as **video paused**). Tiles are memoized: a participant who did not change keeps the same object, so their video element stays attached.
4. **The right quality.** `RoomProvider` connects with `adaptiveStream: true`. The SDK watches the size of each video element and asks for the simulcast layer that fits it: small tiles get a lower layer, a single large tile the full one.
5. **Pages.** Above the page size (9, or `?per=` from 1 to 25), the grid shows one page. For people on other pages it calls `unsubscribe()` on their camera publication, so their video is not received at all; their microphone still is. Showing their page calls `subscribe()` again. Unmounting a tile alone is not enough: a subscribed track keeps arriving even without an element.
6. **Screen shares.** `useTracks({ sources: ['screen'] })` returns the screen shares; each one is drawn wide above the grid.

## Before you go live

- **Phones.** Decoding many videos at once is heavy for a mid-range phone. Use a smaller page size on small screens, for example `perPageFrom(location.search, matchMedia('(max-width: 600px)').matches ? 4 : 9)`.
- **Room size.** A Free project allows 10 participants per room, Pro 25 and Business 100. Plan the page size and the layout for the plan you are on.
- **Speaker view.** This grid gives everyone the same size. For a speaker view, give one tile its own area and pass a smaller box to `bestGrid` for the rest.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| A tile shows initials and never video | That person's camera is off or muted, or the server is holding the video back for bandwidth. Check their camera, then run the [network test](https://purpleume.com/network-test/) |
| Video stays blurry in a large tile | The layer is chosen from the element size; it moves up at the next keyframe. On a weak downlink the server keeps a lower layer |
| `limit_exceeded` at Join | The room is full for your plan |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (camera and microphone without messages, seats, the request limit), of the arithmetic (column counts that always fit, pages, `?per=`, initials) and of the grid (a tile per participant, initials without video, unsubscribe and subscribe across pages, your own camera left alone, screen shares above). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [simulcast](https://purpleume.com/docs/simulcast/).
