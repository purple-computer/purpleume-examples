# A live video moderation demo in React

One page that shows what video moderation does before you turn it on for your users. The sender panel sends your camera into a demo room with moderation on, the viewer panel watches the same room as another person would, and a log prints every moderation event the viewer receives. Buttons switch the project's action between notify, blur and block, a list shows the incidents purpleUMe recorded for the room, and `npm run clip` sends a prepared video into the room with FFmpeg over WHIP, so nobody has to act anything out on camera.

**On the Pro plan, the free allowance and the beta credit cover about 134 hours of the demo a month during the beta** (the two panels, the sender's camera moderated), and the free allowance alone about 67 hours after it. A running clip is one more participant and one more moderated video. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video. After that, moderation pauses until the next month, and the project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=moderation-live-demo&project-name=moderation-live-demo&repository-name=moderation-live-demo&env=PURPLEUME_API_SECRET,DEMO_PASSCODE&envDescription=The%20secret%20of%20an%20API%20key%20of%20a%20project%20kept%20for%20this%20demo%20(pum_sk_...)%20and%20a%20demo%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: the API key secret of a project kept for this demo, and the page's passcode. On Vercel, Vite builds the page and the files in `api/` run as functions.

**Use a project of its own.** The action buttons change the moderation settings of the whole project the key belongs to, not one room. Never give this page the key of the project your users are on.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `POST /api/token`: the sender's token (camera, moderation on) and the viewer's (receive only); with `clip: true`, a token for FFmpeg and the WHIP address |
| [`api/settings.js`](api/settings.js) | `POST /api/settings`: reads the project's actions, or sets notify, blur or block for every category |
| [`api/incidents.js`](api/incidents.js) | `POST /api/incidents`: the room's recent incidents from the REST API |
| [`api/_lib.js`](api/_lib.js), [`api/_rest.js`](api/_rest.js) | The passcode check, seats, the request limit, and the REST client |
| [`clip.mjs`](clip.mjs) | `npm run clip -- <file>`: gets a clip token from the demo server and runs FFmpeg to send the file over WHIP, in a loop |
| [`src/App.tsx`](src/App.tsx) | The start form, and one `RoomProvider` per panel |
| [`src/Sender.tsx`](src/Sender.tsx), [`src/Viewer.tsx`](src/Viewer.tsx) | The two panels |
| [`src/VideoTile.tsx`](src/VideoTile.tsx), [`src/moderation.ts`](src/moderation.ts) | A tile with what moderation says about its video, and the lines of the log |
| [`src/ModerationLog.tsx`](src/ModerationLog.tsx) | The `moderation`, `trackModerationStatus` and `moderationStatus` events, newest first |
| [`src/Settings.tsx`](src/Settings.tsx), [`src/Incidents.tsx`](src/Incidents.tsx) | The action buttons and the incident list |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account. For the clip, you also need FFmpeg 8.1 or later built with the `whip` muxer: check with `ffmpeg -hide_banner -muxers | grep whip`.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project for the demo and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once. Moderation can stay off by default in that project: the demo's tokens turn it on for what they send.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/moderation-live-demo
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `DEMO_PASSCODE` of 12 or more characters, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and click **Start**. Your camera appears in the sender panel and, a moment later, in the viewer panel. The sender panel says whether your camera is checked by moderation, and each tile shows **Checked** once its first frames were analysed.
5. To see a flag, put `ROOM=<the room the page shows>` in `.env` and send a clip in a second terminal:

   ```sh
   npm run clip -- path/to/clip.mp4
   ```

   The clip appears as **Test clip** in the viewer panel. Click **blur**, **block** or **notify** and play the clip again to compare: the log prints each flag with its category and action, and **Load** in the incident list shows what purpleUMe recorded. Ctrl+C stops the clip.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4403 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `moderation-live-demo/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `DEMO_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Run the clip from your computer with `SERVER_URL` set to the Render address.

## How it works

1. **Moderation on through the token.** The sender's token and the clip's token carry `moderation: true`, which turns moderation on for that participant's video whatever the project's default. The viewer's token has `publish: false`, so it sends nothing and nothing of it is moderated.
2. **Two connections on one page.** Each panel has its own `RoomProvider` and its own identity. The sender has `subscribe: false` and sends no microphone, so the page does not hear itself.
3. **What a tile shows.** `VideoTile` reads `moderation` and `flag` of the camera track. `<VideoTrack>` blurs a video flagged with blur and blacks out one flagged with block by itself; the tile adds the words (category and action). Flagged with notify, the video plays and the tile shows a badge. `clear` means the frames were analysed and nothing was flagged.
4. **The log.** `useRoomEvent` listens for `moderation` (flagged, clear, paused, resumed), `trackModerationStatus` (a track not analysed for a while, with the fail mode) and `moderationStatus` (moderation of the room available or not), and keeps the last 100, newest first.
5. **The action buttons.** `/api/settings` sends `PATCH /v1/moderation/settings` with the same action for `sexual`, `violence` and `dangerous`. Categories are merged, so every other setting stays as it was; the function logs the actions before and after. `disconnect` is left out: it removes the sender from the room.
6. **The incidents.** `/api/incidents` calls `GET /v1/moderation/incidents` for the room and shows the time, the identity, the category, the score and the action. purpleUMe keeps the metadata, not the frames.
7. **The clip over WHIP.** `clip.mjs` asks the demo server for a clip token and runs FFmpeg: the file in a loop at its own speed, H.264 Constrained Baseline without B-frames, at most 720p, Opus sound, `-f whip` with the token as `-authorization`. WHIP sends the video as the `camera` source.

## Before you go live

- **Not for users.** This page is for your team. Keep it behind your sign-in, on a project of its own, and do not link it from your app.
- **What moderation covers.** It looks at video only, in the sexual, violence and dangerous categories. It does not check sound or chat, and does not estimate age.
- **Your production tiles.** Build them for all three outcomes: a blurred tile, a tile that goes dark, and a participant who leaves with the reason `moderation` (the `disconnect` action).
- **The clips.** Use footage you are allowed to use, and keep it off the public web.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong demo passcode` | Check `DEMO_PASSCODE`; it needs 12 or more characters, or nothing is allowed |
| **Your camera is not checked by moderation** | The reason is in brackets. `remote_not_allowed`: the room's region analyses frames elsewhere and the project does not allow it; `region_none`: the region offers no moderation. With no reason, check the Free plan's moderation hours in the dashboard |
| **Moderation unavailable** | Moderation of the room is down for a moment; the fail mode decides whether video keeps flowing |
| The tile shows **Checked** but the clip is never flagged | Scores below the threshold (0.8 by default) are not flagged; try clearer footage, or lower the threshold for the demo project in the dashboard |
| FFmpeg does not know the `whip` format | Your FFmpeg has no whip muxer; use a build with it (8.1 or later, with OpenSSL) |
| FFmpeg ends with `Could not write header` | FFmpeg uses the first candidate of the answer only; run it again, and allow UDP out |
| `limit_exceeded` | The room is full for your plan |
| `device_permission_denied` | Allow the camera for the site in the browser |

## Test

```sh
npm test
```

runs the tests of the token function (the sender's, viewer's and clip's grants and the moderation claim, seats, the passcode, the room name, the request limit, a missing secret), the settings and incident functions against a stubbed REST client (absent categories, one action for every category, refused actions), the clip script (FFmpeg's arguments, the token request) and the tiles and the log (each moderation state, the events, newest first). No request goes to purpleUMe.

More: [moderation](https://purpleume.com/docs/moderation/), [React SDK](https://purpleume.com/docs/react-sdk/), [REST API](https://purpleume.com/docs/api/), [WHIP](https://purpleume.com/docs/whip/).
