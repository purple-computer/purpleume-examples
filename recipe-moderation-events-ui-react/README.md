# React recipe: moderation state on video tiles

A Vite + React call whose tiles say what moderation did to each video: a caption over a blurred video, a card over a blocked one, a small badge for checked, not checked or paused, a banner when your own camera is flagged, and a side panel with every moderation event of the call. Built on the track state and the events of [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-events-ui-react&project-name=recipe-moderation-events-ui-react&repository-name=recipe-moderation-events-ui-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/moderation.ts`](src/moderation.ts) | `moderationView(track)`: what a tile shows for each moderation state, and the words for each event |
| [`src/VideoTile.tsx`](src/VideoTile.tsx) | One camera with its caption, card or badge, from `TrackState.moderation` and `flag` |
| [`src/ModerationLog.tsx`](src/ModerationLog.tsx) | Listens to `moderation`, `trackModerationStatus` and `moderationStatus` once for the call, and lists them in a side panel |
| [`src/Call.tsx`](src/Call.tsx) | The tiles, the banner for your own camera, and the status line from `useModeration()` |
| [`src/App.tsx`](src/App.tsx) | The join form and `RoomProvider` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token for the camera and the microphone |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once. Turn on video moderation for the project and pick an action per category (`notify`, `blur`, `block` or `disconnect`); see [Moderation](https://purpleume.com/docs/moderation/).
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-events-ui-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. With moderation on, each tile shows **Checked** once its video has been analysed. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-moderation-events-ui-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The state is in the track.** Every `TrackState` of `@purpleume/react` has `moderation` (`off`, `clear`, `flagged`, `unavailable` or `paused`), `flag` (the `category` and the `action` while it is flagged) and `moderationPause` (why and until when moderation is paused). A verdict on one track makes only that participant a new object, so `VideoTile`, wrapped in `memo`, is drawn again only for the person concerned.
2. **What the tile shows.** `moderationView(track)` turns the state into one of three things. **blur**: the SDK already blurs the video, so the tile adds a caption, **Blurred: violence**. **block** and **disconnect**: the server stops the video and the SDK shows black, so the tile adds a card with the person's name and the reason. **notify**, **unavailable**, **paused** and **clear**: the video plays, with a small badge under it.
3. **No second blur.** The SDK blurs and blacks out the video element with its CSS `filter`, and `VideoTrack` does not let you set one. The caption and the card are separate elements on top, so the words stay sharp.
4. **Your own camera.** Your preview is moderated too. When `camera.track.moderation` from `useCamera()` is `flagged`, a banner at the top says so and what the others see.
5. **The side panel.** `ModerationLogProvider` listens with `useRoomEvent` to `moderation` (flagged, cleared, paused, resumed), `trackModerationStatus` (one track not analysed, or again) and `moderationStatus` (moderation down or back for the room), once for the whole call, and keeps the newest 100 lines in a context. Tiles do not listen to events themselves, so tiles that come and go leave no listeners behind.
6. **The status line.** `useModeration()` says whether your video is analysed right now (`videoModerated`), why not when your project asked for it (`unmoderatedReason`), and whether moderation is available in the room.

## Before you go live

- **Staff records.** What users see is in the SDK; what staff review is on your server. Use the `moderation.flagged` webhook and the incidents of the REST API for that, as in the `moderation-admin` example. The `incidentId` of a `moderation` event is the same id.
- **Before you joined.** A track flagged before you joined is `flagged` without `flag`, because the verdict came earlier. The tile then shows **Hidden by moderation** without a category.
- **Paused moderation.** On the Free plan, moderation pauses when its monthly minutes are used up; video then plays without being checked, and the tiles say **Not checked by moderation (paused)**. Decide what your app does with unchecked video.
- **What is checked.** Moderation checks video in the categories `sexual`, `violence` and `dangerous`. Audio and chat are not checked.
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
| **Your video is not checked by moderation** and no badges | Moderation is off for the project; turn it on in the dashboard |
| **Not checked by moderation right now** | That track is not analysed at the moment; the side panel shows the reason |
| **Not checked by moderation (paused)** | The account's moderation is paused, for example the Free plan's monthly limit |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (grants, seats, the request limit), of `moderationView` for every state and action, of `VideoTile` (caption, card, badge, your own tile), and of the side panel, which gets `moderation`, `trackModerationStatus` and `moderationStatus` events in the shapes of `@purpleume/rtc`. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [React SDK](https://purpleume.com/docs/react-sdk/).
