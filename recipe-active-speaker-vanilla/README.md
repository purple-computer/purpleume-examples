# Highlight who is speaking, in plain JavaScript

A call page that puts a green ring around the tile of whoever is talking, moves the main speaker to the front of the grid, and writes "Speaking: *name*" above it. Your own tile lights up too, and a line warns you when you talk while muted. The levels are measured in each browser with the Web Audio API from the audio tracks the purpleUMe SDK delivers. One HTML file with no build step, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-active-speaker-vanilla&project-name=recipe-active-speaker-vanilla&repository-name=recipe-active-speaker-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, `meter()` puts an analyser on each microphone, `tick()` decides who is speaking and `chooseMain()` picks the main speaker |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-active-speaker-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 on two computers, or in two windows with headphones, and join the same room. Talk in turn and watch the ring move.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-active-speaker-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One AudioContext.** It is created inside the **Join** click, so the browser lets it run instead of starting it suspended.
2. **A meter per microphone.** On `trackSubscribed` for an audio track, the page attaches the track as usual (the SDK's audio element plays it) and, next to that, feeds `track.mediaStreamTrack` into `createMediaStreamSource` → `AnalyserNode` → a silent gain → the destination. Playback is untouched; the analyser only listens.
3. **Your own meter.** Muting with `setMuted` silences the published track, so your own meter reads a `clone()` of your microphone track instead. That is what lets the page say "You are muted" while you talk. The clone is stopped when you leave, and replaced on `trackRestarted`.
4. **Deciding who speaks.** Every 50 ms, `tick()` reads each analyser, computes the RMS level and smooths it. Someone counts as speaking after 150 ms above the threshold and stops after 500 ms below it, and the ring fades out with a CSS transition. A participant whose microphone publication is `muted` never counts, so noise from a muted track cannot light them up.
5. **The main speaker.** The loudest speaking participant becomes the candidate; only after leading for one second does the main tile change (CSS `order: -1`) and the "Speaking:" line update. Two people talking over each other do not make the layout flicker.
6. **Clean-up.** `trackUnsubscribed` and `participantLeft` disconnect that person's analyser and clear their ring.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `speaker-<room>` that allows the camera and the microphone and nothing else, with a "seat" for reconnecting as the same identity.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **Tune on real microphones.** Laptop fans and typing give steady low levels. Try `THRESHOLD` (0.02 here) with your users' hardware; the hold times matter more than the exact number. Noise is not filtered beyond what the browser's noise suppression does.
- **Many speakers.** Every viewer runs one analyser per remote microphone. For a few dozen people that is small; for a large webinar, mark speakers from the host's side instead.
- **Background tabs.** Browsers slow timers in hidden tabs to about once a second, so rings update less often there. Nothing depends on it.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| No ring ever appears | Raise your voice or lower `THRESHOLD`; check that the person is not muted |
| Rings flicker on background noise | Raise `THRESHOLD` or `START_MS` |
| Your own ring lights up from the other window's voice | Use headphones; without them both windows hear each other's speakers |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: the identity and grants in the token, seats, the room and name checks, and the request limit. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
