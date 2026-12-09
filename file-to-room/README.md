# Play a video file into a room with FFmpeg over WHIP

Sometimes a room needs a video that is not a camera: a recorded talk premiered while the speaker answers questions, an intro loop before a show, a test feed. This example is a small playout server: a host picks a file and a room in a web panel, the server starts FFmpeg, and FFmpeg reads the file in real time, encodes it to H.264 Constrained Baseline and Opus, and publishes it into the room over [WHIP](https://purpleume.com/docs/whip/). Viewers see it as a participant named after the file, and a message tells their page when playback starts and ends.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours a month of a file played to 9 viewers during the beta** (10 participants, 720p, video not moderated), and the free allowance alone about 69 hours after it. If your project moderates video by default, the played video is moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`playout.mjs`](playout.mjs) | The worker: mints the playout token, builds FFmpeg's arguments, starts and stops FFmpeg, posts messages on the `playout` topic, removes a failed playout from the room |
| [`app.mjs`](app.mjs) | The HTTP API: the host panel's routes behind `HOST_PASSCODE`, viewer tokens behind `VIEWER_PASSCODE`, the media library |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts everything |
| [`public/host.html`](public/host.html) | The host panel (`/host`): room, source, loop, **Start**, **Restart from the beginning**, **Stop** and the state of each playout |
| [`public/index.html`](public/index.html) | The viewer page (`/`): joins with `@purpleume/rtc` from a CDN, shows the file large, shows "Now playing" from the messages |
| [`test/playout.test.mjs`](test/playout.test.mjs) | Tests of FFmpeg's arguments, the token, start, stop, failure, the library and the passcodes, with FFmpeg and the REST API replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container with FFmpeg 8.1.4 built from source, and the Railway and Render settings |

## Run it

You need Node.js 20.6 or later, FFmpeg 8.1 or later built with the `whip` muxer, and a purpleUMe account. The [`Dockerfile`](Dockerfile) builds such an FFmpeg; on your computer, check yours with `ffmpeg -hide_banner -muxers | grep whip`. Many distribution packages leave the muxer out, because it needs FFmpeg built with OpenSSL (`--enable-openssl`).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/file-to-room
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` and a `VIEWER_PASSCODE` (12 characters or more each). If `ffmpeg` on your PATH has no whip muxer, set `FFMPEG_PATH` and `FFPROBE_PATH` to one that has.
4. Put a video file (`.mp4`, `.m4v`, `.mov`, `.mkv` or `.webm`) in `media/`, or use the built-in `test-pattern`. Start the server:

   ```sh
   npm run dev
   ```

5. Open http://localhost:3000, type the room `lobby` and the viewer passcode, and click **Watch**. In another window open http://localhost:3000/host, type the host passcode, pick the file and click **Start**. After a few seconds the viewer page shows the video and "Now playing".

### On Railway

Create a service from this repository with the root directory `file-to-room`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `VIEWER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Attach a volume at `/app/media` and upload your files to it, or put them in `media/` before you deploy so that they are built into the image. The first build takes several minutes, because it compiles FFmpeg.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `file-to-room/render.yaml`. Render asks for the secret and the passcodes, builds the Dockerfile and checks `GET /healthz`. Add a disk at `/app/media` for your files.

## How it works

1. **The playout token.** `new AccessToken({ apiSecret }).mint({ room, identity: 'playout', name: <file name>, ttl, grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false } })`. WHIP checks the token when the session starts, so the ttl is the file's length (from `ffprobe`) plus an hour, at most 24 hours; a loop gets 24 hours. The token is the stream key: it says which room the stream goes to and as which identity.
2. **FFmpeg.** `-re` reads the file at its normal speed (`-stream_loop -1` in loop mode). Video: scaled down to 720p if larger, 30 fps, `libx264 -profile:v baseline -bf 0 -g 60` (a keyframe every 2 s, no B-frames), 1500 kbit/s constant. Audio: `libopus` at 48 kHz, stereo. Output: `-f whip -ts_buffer_size 1048576 -pkt_size 1200 -authorization <token> https://global.rtc.purpleume.com/whip`. These are the encoder requirements of the WHIP docs; the room's class is 720p. `-ts_buffer_size` enlarges the UDP send buffer: without it, the whip muxer can stop after a few seconds. The whip muxer needs FFmpeg 8.1 or later.
3. **In the room.** The WHIP publisher is an ordinary participant: viewers get `participantJoined` and `trackSubscribed` for its camera and microphone tracks, and it counts towards the room's size like anyone else.
4. **Now playing.** FFmpeg prints nothing when its WHIP session is up, so after it has run for 4 seconds the worker posts `{"state":"playing","title":...}` with `sendMessage(room, { payload, topic: 'playout' })` from the REST API. When FFmpeg exits it posts `{"state":"ended"}`. The viewer page connects with `messages: true`, listens to `message` on that topic, and accepts only messages without a sender, which come from the server.
5. **Stop and restart.** **Stop** sends FFmpeg `SIGINT`; FFmpeg then ends its WHIP session with `DELETE`, and viewers see the participant leave at once. **Restart from the beginning** stops and starts the same file. Stopping the server (a deploy) stops every playout the same way.
6. **Failures.** FFmpeg connects to the first ICE candidate in the server's answer only. When that candidate is TCP or an address the host cannot reach (IPv6 on an IPv4-only host), the session does not come up (`Could not write header`), and the worker starts FFmpeg again, up to 5 times. When FFmpeg exits with an error after that, the panel shows the last lines of its output, and the worker removes the `playout` participant with `participants.remove`, so a broken stream cannot leave a frozen picture in the room.
7. **Viewers.** `POST /api/viewer-token` checks `VIEWER_PASSCODE` and the room and mints a watch-only token (`publish: false`). It also returns a "seat" (the identity with an HMAC), so that `getToken` gets the same identity when the SDK reconnects.

## Before you go live

- **Your sign-in.** Replace the passcodes with your authentication: the panel for your staff, the viewer page for your users. Decide the rooms from your data instead of `ROOMS`.
- **CPU.** Each running playout is a live x264 encode. One 720p playout takes about one CPU core; size the service for the number of rooms that play at the same time. Files already encoded at 720p and 30 fps are cheaper to encode.
- **One process.** The playouts live in the server's memory. Run one instance; with more, route each room's requests to the instance that plays it.
- **The token on the command line.** FFmpeg takes the token as an argument, so other processes in the same container can see it. It only allows publishing as `playout` in that room until it expires; to cut a stream off, remove the participant with the REST API.
- **Network.** FFmpeg's whip muxer connects to the first candidate of the server's answer and does not use TURN. The host must allow outbound UDP. Watch the log for `WHIP connect failed ... trying again`: a few are expected, a playout that fails after 5 tries points to the network.
- **Rights.** Everyone in the room watches the file live. Play only content you may stream to them. For each viewer's own copy, play it in each viewer's player and keep the positions in step with messages instead.
- **HTTPS.** Browsers play the video on plain `http://` pages, but your users' camera pages, if you add any, need `https://`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET and HOST_PASSCODE (12 characters or more) on the server` | Put them in `.env` (or the service's variables) and restart |
| `failed: ... Unknown format 'whip'` or `Requested output format 'whip' is not a suitable output format` | This FFmpeg has no whip muxer. Use the Docker image, or set `FFMPEG_PATH` to an FFmpeg 8.1 or later built with `--enable-openssl` |
| `failed: ... UDP send blocked, please increase the buffer via -ts_buffer_size` | The playout runs FFmpeg with `-ts_buffer_size 1048576`; if you changed the arguments, put it back, or raise it |
| `failed: ... could not start ffmpeg` | FFmpeg is not on the PATH; set `FFMPEG_PATH` |
| `failed: ... ssl/tls alert bad certificate` | FFmpeg 8.0.x makes its DTLS certificate with a serial number that is negative about half the time, and the media servers refuse it. Use FFmpeg 8.1 or later |
| `failed: ... 401` | The token was refused: check the secret, and that the key has not been revoked |
| `failed: ... 403` | The room is full, the project's participant limit is reached, or the identity `playout` was banned from the room |
| `failed: ... Network is unreachable` or `Protocol tcp is not supported by RTC` | All 5 tries got a first candidate FFmpeg cannot use. Start again; if it keeps failing, check the host's outbound network (UDP) |
| The video plays but the viewer page shows no "Now playing" | The message is sent 4 s after the start; check the server's log for `message not sent` |
| Viewers get audio but no video | The file's picture is larger than 720p and was not scaled, or its bitrate is far above 1500k: keep the `-vf` and `-b:v` settings |
| `source: not in the library` | The file is not directly in `MEDIA_DIR`, or its extension is not one of `.mp4 .m4v .mov .mkv .webm` |

## Test

```sh
npm test
```

runs the tests with FFmpeg and the REST API replaced: FFmpeg's arguments, the playout token's identity, grants and ttl, the messages at start and end, `SIGINT` on stop, the removal after a failure, the media library's path checks, and the passcodes. No request goes to purpleUMe and FFmpeg is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
