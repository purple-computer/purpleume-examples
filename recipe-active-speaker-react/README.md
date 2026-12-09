# React recipe: highlight who is speaking

A Vite + React call that puts a green ring on the tile of whoever is talking, shows the main speaker in a large tile with "Speaking: *name*" above it, and sorts the people list by who spoke last. Each page measures only its own microphone and tells the others "speaking" or "quiet" with a room message, so no browser analyses anybody else's audio. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and room messages.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-active-speaker-react&project-name=recipe-active-speaker-react&repository-name=recipe-active-speaker-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/SpeakersProvider.tsx`](src/SpeakersProvider.tsx) | Sends your own speaking flag on the `speaking` topic when it changes, keeps everyone's flags, and clears them on mute and departure |
| [`src/useSpeaking.ts`](src/useSpeaking.ts) | Meters a clone of your microphone track with the Web Audio API every 50 ms |
| [`src/speaking.ts`](src/speaking.ts) | The detector (on after 150 ms of voice, off after 600 ms of quiet), the message format, the reducer, the people order and the main-speaker hold |
| [`src/Call.tsx`](src/Call.tsx) | The main tile, the rings, the "Speaking:" line, the people list, and the muted hint |
| [`src/App.tsx`](src/App.tsx) | The join form and `RoomProvider` with messages on |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-active-speaker-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 on two computers, or in two windows with headphones, and join the same room. Talk in turn and watch the ring and the main tile move.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-active-speaker-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Your own level.** `useSpeaking` takes the browser track of your microphone (`useMicrophone().track.track.mediaStreamTrack`), clones it and feeds the clone into an `AnalyserNode`. Every 50 ms it computes the RMS level. The detector turns the flag on after 150 ms above the threshold and off after 600 ms below it, so a cough or a breath between words does not flicker. Metering a clone keeps working while you are muted, which is how the page can say "You are muted" when you talk; the flag sent to the others stays false while muted.
2. **Telling the others.** `SpeakersProvider` sends `{"speaking":true}` or `{"speaking":false}` with `room.sendMessage` on the `speaking` topic, only when the flag changes. A newcomer who joins while you talk gets your flag directly (`to`), on `participantJoined`.
3. **Receiving.** The `message` event carries `from`, which the server sets, so a page can only speak for itself; messages without `from` come from your server through the REST API and are ignored here. Flags live in one reducer, and a flag that did not change keeps the same state, so nothing re-renders.
4. **No ring left behind.** `participantLeft` clears the flag, and so does a muted or missing microphone in `useParticipants()`, in case the last "quiet" was lost. `trackRestarted` (capture restarted after the page came back from the background) makes the hook meter the new browser track.
5. **The main tile.** `mainSpeaker` keeps the current main speaker while they talk and for two seconds after; then the most recent speaker takes the large tile. The people list puts those speaking first, then the others by when they last spoke.

## Before you go live

- **Tune on real microphones.** Laptop fans and keyboards give steady low levels. Try `THRESHOLD` (0.02 here) with your users' hardware; the hold times matter more than the exact number. Noise is filtered only by the browser's noise suppression.
- **A lost connection cannot send "quiet".** A page that drops while speaking keeps its ring on the others' screens until its microphone shows as muted, it leaves, or it comes back and sends again. Add a timeout (for example, clear a flag after 30 seconds without a message) if that matters to you.
- **Large rooms.** Each change is one small message to everyone; in a room of 100 that is 99 deliveries per change. Measure on your own call sizes, or send flags only from the people allowed to speak.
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
| Your own ring works, the others never get one | Messages are not open: check `options={{ messages: true }}` on `RoomProvider` and `message: true` in the grants |
| No ring ever appears | Speak louder or lower `THRESHOLD`; check that you are not muted |
| Rings flicker on background noise | Raise `THRESHOLD` or `START_MS` |
| Your ring lights up from the other window's voice | Use headphones; without them each window hears the other's speakers |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the `message` grant, seats, the request limit), of the detector (start and stop delays, short blips), of the message format and reducer, of the people order and the main-speaker hold, and of `SpeakersProvider` (only changes are sent, newcomers are told, other people's flags are kept and cleared on mute and departure). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/).
