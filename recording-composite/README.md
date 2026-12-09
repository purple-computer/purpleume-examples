# Combine per-track recordings into one video with FFmpeg

[go-recorder](../go-recorder/) joins a room and writes one file per track: faithful, but not something people can watch. This worker turns a room's folder of those files into one MP4 after the room ends. A `room.finished` webhook queues the room; the job reads each person's display name from the event log, lines the files up by the start time in their names, and has FFmpeg draw a grid of the cameras with everyone's audio mixed into one track. Staff can list the jobs and start one again.

**purpleUMe bills the recorder as a participant for the minutes it is in the room**, at the room's class like everyone else (see [pricing](https://purpleume.com/pricing/)). Composing runs on your worker: a one-hour room of six people takes several minutes of a whole CPU.

| File | What it does |
| --- | --- |
| [`compose.mjs`](compose.mjs) | Reads go-recorder's file names, works out each file's offset and length, and builds and runs the FFmpeg command. Also runs on its own: `node compose.mjs recordings/<room>` |
| [`app.mjs`](app.mjs) | The worker's HTTP side: the `room.finished` webhook, the job queue (one job at a time), display names from `GET /v1/events`, and the staff endpoints behind `ADMIN_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the worker |
| [`test/composite.test.mjs`](test/composite.test.mjs) | Tests of the file names, the plan, FFmpeg's arguments, the length from packet times, the webhook signature, the queue, the names and the passcode, with FFmpeg replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The worker's container with FFmpeg and a font, and the Railway and Render settings with a disk for the recordings |

## Run it

You need Node.js 20.6 or later, FFmpeg and ffprobe (any recent version: composing needs no WHIP), Go 1.26 or later for go-recorder, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recording-composite
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, an `ADMIN_PASSCODE` of 12 characters or more, and `PORT=3001` (the quickstart below uses 3000). Start the worker with `npm run dev`.
4. In the dashboard, add a webhook endpoint for `room.finished` that points at `https://<your worker>/webhooks/purpleume` (a tunnel such as `cloudflared tunnel --url http://localhost:3001` while you try it on your computer), and put its signing secret (`whsec_...`) in `PURPLEUME_WEBHOOK_SECRET`. Restart the worker.
5. Record a room into the worker's folder, one folder per room:

   ```sh
   cd ../go-recorder
   PURPLEUME_API_SECRET=pum_sk_... go run . -room quickstart -dir ../recording-composite/recordings/quickstart
   ```

   and open the [quickstart](../quickstart/) in two browser tabs: it joins the room `quickstart`. When everyone has left, the recorder leaves after a minute, the room ends, and `room.finished` queues the job: `recordings/quickstart/composite.mp4` appears next to the track files.

To compose a folder by hand, without the webhook: `npm run compose -- recordings/standup`, or `POST /api/compose` with `{ "room": "standup" }` and `Authorization: Bearer <ADMIN_PASSCODE>`. `GET /api/jobs` lists the jobs with their state.

### On Railway

Create a service from this repository with the root directory `recording-composite`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Add a volume mounted at `/data/recordings`, set `PURPLEUME_API_SECRET`, `PURPLEUME_WEBHOOK_SECRET` and `ADMIN_PASSCODE` in the service's variables, and give it a public domain for the webhook. Run go-recorder where it can write to the same volume (a second service with the volume, or copy each room's files into `/data/recordings/<room>/` before the webhook arrives).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recording-composite/render.yaml`. Render asks for the secrets and the passcode, builds the Dockerfile, mounts a 20 GB disk at `/data/recordings` and checks `GET /healthz`.

## How it works

1. **The files.** go-recorder names each file `<start in ms>-<identity>-<source>-<kind>.mkv`, the start counted from when the recorder joined. The earliest start is the composite's time zero, and every file is placed at its start minus that. Files written live carry no duration in their header, so ffprobe lists each file's packet times and the length is the last minus the first (no decoding).
2. **The tiles.** One tile per person in the order they first appeared, and one more for a screen share. A person who reconnected has several files of a kind; each is placed at its own start in the same tile. The grid grows square: one full frame, two side by side, up to four in a 2x2, then three columns and more.
3. **The video.** Each tile is a background of the room's length. Every video is cut to start at zero, brought to 30 fps (live files vary), fitted into the tile, delayed to its start with `tpad`, and laid over the background with `overlay=eof_action=pass`, so the tile shows the background before someone joins and after they leave. `-reinit_filter 0` keeps one filter chain per file: a browser lowers its resolution when the network is poor, and without it FFmpeg rebuilds the chain mid-file and the timing starts again from zero. A name is drawn at the bottom of each tile, and `xstack` joins the tiles.
4. **The audio.** Each audio file is delayed to its start with `adelay` and `amix` mixes them with normalisation off, so nobody gets quieter when more people talk, with a limiter after it.
5. **The file.** H.264 (`libx264 -crf 23`) and AAC at 128 kbit/s, with `-movflags +faststart` so it starts playing before it is downloaded.
6. **Names.** `room.finished` carries the room's name and session ID. The job reads `participant.joined` events of that session from `GET /v1/events` (kept 30 days), so it also works for a room whose other webhooks were missed, and writes them to `names.json` next to the files. Names are user input: everything but letters, digits, spaces and `. _ -` is dropped before they go into FFmpeg's `drawtext`. Without names, the identities are shown.
7. **The queue.** Jobs run one at a time in order, 10 seconds after the webhook (`SETTLE_SECONDS`) so the recorder has closed its files. Each job writes `composite.json` with its state, the number of tiles and the length, or the error. A room already waiting is not queued twice.

## Webhooks

| Event | What the worker does |
| --- | --- |
| `room.finished` | Queues the room's folder `RECORDINGS_DIR/<room name>`. A room name that would leave the folder is ignored |

The signature is checked on the raw body before anything is parsed; a bad signature gets `400`, and an event delivered twice is acknowledged once. Other events get `200` and are ignored.

## Before you go live

- **Storage.** Put the folders on durable storage and upload the MP4 where your app serves recordings (object storage with signed URLs), then mark the recording ready in your database. The job list lives in memory; `composite.json` in each folder is the lasting record.
- **CPU.** Composing decodes every track and encodes the result. Run the worker on a machine with whole CPUs, apart from your web server, and run more workers with a shared queue if rooms end faster than they compose.
- **Recordings are personal data.** Tell people they are recorded, keep the files only as long as you need them, and delete the track files once the composite is checked if nobody needs them.
- **Your sign-in.** Replace `ADMIN_PASSCODE` with your staff sign-in.
- **Gaps.** A camera turned off leaves the tile on the background, and a muted microphone is silence in the mix. When the recorder starts a new file after a reconnect, the new file is placed at its own start.

## If it does not work

| What you see | What to do |
| --- | --- |
| Webhook delivery fails with `500 Set PURPLEUME_WEBHOOK_SECRET` | Put the endpoint's signing secret in `PURPLEUME_WEBHOOK_SECRET` |
| `400 invalid signature` | The secret is from another endpoint, or something between purpleUMe and the worker changed the body |
| `{ "ignored": "room name" }` | The room's name is not a valid folder name for the worker |
| Job `failed`: `ENOENT` | No folder `RECORDINGS_DIR/<room>`: point go-recorder's `-dir` at it, or copy the files there |
| Job `failed`: `no recordings` | The folder has no files named like go-recorder's |
| `spawn ffmpeg ENOENT` | FFmpeg or ffprobe is not on the `PATH`: install it or set `FFMPEG_PATH` and `FFPROBE_PATH` |
| `Cannot find a valid font` or no names on the tiles | Install a font (`fonts-dejavu-core`) or set `FONT_FILE` to a `.ttf` |
| A tile goes empty in the middle of someone's video | An FFmpeg run without `-reinit_filter 0` before that input, with a recording whose resolution changes |
| The names are identities | `PURPLEUME_API_SECRET` is not set, or the room ended more than 30 days ago |

## Test

```sh
npm test
```

runs the tests with FFmpeg replaced: go-recorder's file names, the labels, the grid, the plan with its offsets and length, FFmpeg's arguments (`-reinit_filter 0`, `tpad`, `xstack`, `adelay`, `amix` without normalisation, `+faststart`), the length from packet times, a failing FFmpeg, folder names that would leave the recordings folder, the webhook signature and duplicates, the passcode on the staff endpoints, the names from events of one room session, and a job from start to `composite.json`. No request goes to purpleUMe and FFmpeg is not started.

More: [joining from a server](https://purpleume.com/docs/join-from-server/), [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/), [pricing](https://purpleume.com/pricing/).
