# Moderation state on video tiles, in plain JavaScript

A call page whose tiles say what moderation did to each video: a caption over a blurred video, a card over a hidden one, a small badge for **Checked**, **Not checked by moderation right now** or paused, a banner when your own camera is flagged, and a side panel with every moderation event of the call. One HTML file with no build step, a small module with the words, and one function that hands out connection tokens. It is the plain JavaScript version of [`recipe-moderation-events-ui-react`](../recipe-moderation-events-ui-react/).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. This sample moderates video, which is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-moderation-events-ui-vanilla&project-name=recipe-moderation-events-ui-vanilla&repository-name=recipe-moderation-events-ui-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/moderation.js`](public/moderation.js) | `tileView(publication, flag)`: what a tile shows for each moderation state and action; the verdicts per track; the words for the log and the status line |
| [`public/index.html`](public/index.html) | The page: the `moderation`, `trackModerationStatus` and `moderationStatus` listeners, the tiles with their overlay, the banner and the log |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a moderated token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once. Under moderation, pick an action per category (`notify`, `blur`, `block` or `disconnect`); categories you leave alone use `notify`. See [Moderation](https://purpleume.com/docs/moderation/).
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-moderation-events-ui-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private), type a name in each and click **Join** in both. The status line says **Your video is checked by moderation**, and each tile gets a **Checked** badge. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-moderation-events-ui-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The state is in the publication.** Every video publication has `moderation`: `off`, `clear`, `flagged`, `unavailable` or `paused`, and `moderationPause` (why and until when) while paused. It says that a track is flagged, but not for what.
2. **The verdict is in the event.** `moderation` fires with `state` `flagged` or `clear`, the `category` and the configured `action`. `createFlags()` keeps the category and action of each flagged track by its sid and drops them on `clear` or `trackUnpublished`.
3. **What the tile shows.** `tileView(publication, flag)` turns both into one of three things. **blur**: the SDK already blurs the video element, so the tile adds a caption, **Blurred: violence**. **block** and **disconnect**: the server stops the video and the SDK shows black, so the tile adds a card with the reason. **notify**, **unavailable**, **paused** and **clear**: the video plays, with a small badge on it. `off` shows nothing.
4. **No second blur.** The SDK blurs and blacks out the video element with its CSS `filter` (`autoBlur`, on by default). The caption and the card are separate elements on top, so the words stay sharp.
5. **Your own camera.** Your preview is moderated too. When your camera is flagged, `ownBanner` puts a banner at the top that says what the others see.
6. **The three events.** `moderation` (flagged, cleared, paused, resumed), `trackModerationStatus` (one track not analysed, again, or no longer moderated) and `moderationStatus` (moderation down or back for the room) each add a line to the side panel and redraw the tiles concerned. The panel keeps the newest 100 lines.
7. **The status line.** `localParticipant.videoModerated` says whether your video is analysed right now, `unmoderatedReason` why not when it was asked for, and `room.moderationStatus` whether moderation is available in the room.
8. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `modui-<room>` with the camera and the microphone. It sets `moderation: true`, which moderates this participant's video even when the project's default is off, so the tiles have a state to show.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Moderation by token or by project.** Remove `moderation: true` from `api/token.js` to follow the project's setting in the dashboard, or keep it to moderate this app's rooms whatever the default is.
- **Staff records.** What users see is in the SDK; what staff review is on your server. Use the `moderation.flagged` webhook and the incidents of the REST API for that, as in the [`moderation-admin`](../moderation-admin/) example. The `incidentId` of a `moderation` event is the same id.
- **Before you joined.** A track flagged before you joined is `flagged` without a verdict in the page, because the event came earlier. The tile then shows **Hidden by moderation** without a category.
- **Paused moderation.** On the Free plan, moderation pauses when its monthly minutes are used up; video then plays without being checked, and the tiles say **Not checked by moderation (paused)**. Decide what your app does with unchecked video.
- **What is checked.** Moderation checks video in the categories `sexual`, `violence` and `dangerous`. Audio and chat are not checked.
- **The words.** The caption describes what the service did to a video. Keep it a status, not an accusation against the person.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| **Your video is not checked by moderation (region_none)** or `remote_not_allowed` | The region analyses no frames itself; allow remote processing in the moderation settings |
| **Not checked by moderation right now** | That track is not analysed at the moment; the side panel shows the reason, for example `project_concurrency` |
| **Not checked by moderation (paused)** | The account's moderation is paused, for example the Free plan's monthly minutes |
| **You were removed by moderation.** | A category has the action `disconnect` and your camera was flagged |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the tile logic (every state and action, verdicts before you joined, the banner for your own camera, the log lines for the three events, the status line), of the token function (the identity, grants and `moderation` in the token, seats, the room and name checks, the request limit), and of `server.mjs` started with a made-up secret (the page, `/healthz`, nothing else from the folder, refused requests). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [moderation](https://purpleume.com/docs/moderation/).
