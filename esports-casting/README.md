# Esports casting: two casters over a game feed from OBS, in Next.js

The tournament's observer runs OBS on the spectator machine and sends the game, video and sound, into the match room over WHIP. Two casters in different places open the caster page: they see the game feed and each other, publish their camera and microphone, and read the producer's cue lines (break in 30 seconds, replay coming). Viewers open the watch page, which composes the program itself: the game large, the casters in the corners, all sound mixed by the browser. The producer's panel puts the next match on air, shows the WHIP settings for OBS, sends cues and mutes a caster's microphone from the server during a cough. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour matches a month during the beta** (25 participants in the room, the Pro plan's room size: the feed, two casters, the producer and 21 viewers; 720p, video not moderated), and the free allowance alone about 27 after it. Everyone in the room counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=esports-casting&project-name=esports-casting&repository-name=esports-casting&env=PURPLEUME_API_SECRET,CREW_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20producer%20and%20the%20casters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the match on air, and asks for two values: your API key secret and the crew's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: a token for the match on air; casters publish their camera and microphone, the producer and viewers only watch |
| [`app/api/producer/whip/route.ts`](app/api/producer/whip/route.ts) | The WHIP server and token for OBS: identity `feed`, publish only, valid for four hours |
| [`app/api/producer/cue/route.ts`](app/api/producer/cue/route.ts) | A cue line from the server to the two casters only (`rooms.sendMessage` with `to`) |
| [`app/api/producer/mute/route.ts`](app/api/producer/mute/route.ts) | Mutes or unmutes a caster's microphone from the server (`participants.mute`) |
| [`app/api/producer/match/route.ts`](app/api/producer/match/route.ts), [`lib/event.ts`](lib/event.ts) | The match switcher: the next match in a new room, the previous room closed |
| [`app/api/match/route.ts`](app/api/match/route.ts), [`app/api/crew/sign-in/route.ts`](app/api/crew/sign-in/route.ts) | The match on air, asked every few seconds by every page; the crew's sign-in |
| [`app/stage.tsx`](app/stage.tsx) | The program layout, built from the identities of the tracks: `feed` large, `caster-1` and `caster-2` in the corners |
| [`app/page.tsx`](app/page.tsx) | Client Component: the viewer's page |
| [`app/cast/page.tsx`](app/cast/page.tsx) | Client Component: a caster's page with the program, the cues and the microphone (and "Muted by the producer") |
| [`app/producer/page.tsx`](app/producer/page.tsx) | Client Component: the producer's panel with the preview, the switcher, the OBS settings, the cues and the mute buttons |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later, a purpleUMe account, and OBS Studio 30 or later (or FFmpeg 8 with its `whip` output) for the game feed.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/esports-casting
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CREW_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/producer and sign in with the passcode. Name a match and press **Put on air**, then **Settings for OBS**.
5. In OBS, open **Settings > Stream**, choose the service **WHIP**, and paste the **Server** and the **Bearer Token**. Under **Output**, use the x264 encoder (or a hardware H.264 encoder) with the baseline profile. Add a game capture and press **Start Streaming**. Without OBS, FFmpeg sends a test picture:

   ```sh
   ffmpeg -re -f lavfi -i testsrc2=size=1280x720:rate=30 -f lavfi -i sine=frequency=440:sample_rate=48000 \
     -c:v libx264 -profile:v baseline -tune zerolatency -bf 0 -g 30 -pix_fmt yuv420p -c:a libopus -ar 48000 -ac 2 \
     -f whip -ts_buffer_size 1048576 -authorization "<the bearer token>" https://global.rtc.purpleume.com/whip
   ```

6. In two private windows, open http://localhost:3000/cast and sign in as `caster-1` and `caster-2`. In a third, open http://localhost:3000 and press **Watch**. Send a cue and mute a caster from the producer's panel.

Use headphones or mute the speakers, or the windows will feed back. On your computer the match on air is kept in memory, so it is gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `esports-casting/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the match on air can stay in memory, but it is lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep it.

## How it works

1. **A room per match.** **Put on air** stores the match with a new room name, `match-<name>-<random>`, and closes the previous match's room. Every page asks `GET /api/match` every four seconds; when the room changes, it gives `RoomProvider` a new `key` and joins the new room.
2. **The game feed is WHIP.** `POST /api/producer/whip` mints a token with the identity `feed`, `publish: true`, `subscribe: false` and the sources `camera` and `microphone`. The token is the stream key: OBS uses it again each time it reconnects, so it is valid for four hours, not ten minutes like the browser tokens. In the room, OBS is an ordinary participant whose tracks are `camera` and `microphone`.
3. **Who publishes.** `POST /api/token` reads the role from the signed cookie: `caster-1` and `caster-2` publish their camera and microphone; the producer and viewers get `publish: false`. A viewer without a cookie gets a random id, kept in a cookie, so a reload keeps the same identity.
4. **The program.** Each browser lays it out from the identities of the tracks (`useTracks`): the `feed` camera large, the casters in the corners. `RoomAudio` plays the game sound and both casters. The casters hear the game through the same room as the viewers, so their reactions line up with the picture. A browser that blocks sound shows **Play sound**.
5. **Cues.** `POST /api/producer/cue` sends the line from the server with `rooms.sendMessage`, topic `cue`, `to: ['caster-1', 'caster-2']`: viewers never receive it. A message from the server has no `from`, and the caster page shows only those, so nobody in the room can fake a cue. The caster page opens messages with `messages: true` in the provider's options; receiving needs no grant.
6. **Mute from the panel.** `POST /api/producer/mute` calls `participants.mute` for the caster's `microphone`. The caster's page shows **Muted by the producer**; the caster cannot unmute it (the SDK answers `forbidden`), and it holds until the producer unmutes it or the room closes, even if the caster rejoins.

## Before you go live

- **Room size.** Everyone in the match room is a participant: the feed, the casters, the producer and every viewer. For an audience larger than your plan's room size (100 on Business), give viewers another path: [WHEP](https://purpleume.com/docs/whep/) playback pages, or a Go program in the room that writes HLS for your own player.
- **Resolution.** Rooms are 720p by default. To keep small in-game text readable, add `maxResolution: '1080p'` to every token of the room (the Business plan and up), and set OBS to 1080p.
- **Screen share is not the game feed.** Browser screen share does not send audio, so the game sound would be missing. Keep the game on WHIP from OBS.
- **OBS before the event.** WHIP is in beta: test the observer machine's OBS version and encoder with the real network a day before.
- **Your sign-in.** Replace the crew passcode with accounts for the producer and each caster, and hand out the WHIP token only to the observer.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set CREW_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the match needs Redis: add Upstash under Storage in the project, and deploy again |
| `no match is on air yet` | The producer has to press **Put on air** |
| "Waiting for the game feed..." | OBS is not streaming into this match: after a match switch, OBS needs the new token from **Settings for OBS** |
| Viewers get only sound from OBS, or only the picture | Use H.264 baseline (or VP8) and Opus; see the [WHIP docs](https://purpleume.com/docs/whip/) |
| `no caster is in the room` | Cues go to the casters only; wait for one to join |
| `limit_exceeded` when joining | The room reached your plan's size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a stand-in for the REST client: the casters', the producer's and a viewer's grants, a viewer's identity kept by its cookie, the WHIP token (identity `feed`, publish only, four hours), the match switcher closing the previous room, a cue sent to the casters only, mute and unmute of a caster's microphone, `not_found` when nobody is in the room, and producer-only routes with a forged cookie. No request goes to purpleUMe.

More: [WHIP](https://purpleume.com/docs/whip/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/).
