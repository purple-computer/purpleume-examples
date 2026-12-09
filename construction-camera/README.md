# Construction site cameras for remote inspection

A building site has IP cameras on poles and a site lead with a phone. A small computer in the site office pulls each camera's RTSP stream, FFmpeg encodes it again as H.264 Constrained Baseline and publishes it into the site's room over [WHIP](https://purpleume.com/docs/whip/), one participant per camera. Inspectors and clients open a page that shows every camera in a grid; inspectors talk to the site lead, who shows details with the phone's back camera, and clients only watch. Joins and leaves arrive by webhook and go into an inspection log next to the inspectors' notes.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours of site time a month during the beta** (2 cameras, the site lead and 7 viewers: 10 participants, 720p, video not moderated), and the free allowance alone about 69 hours after it. Every camera is a participant for as long as it sends, so cameras that run all day while nobody watches cost the same as cameras that are watched. If your project moderates video by default, the cameras are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`gateway.mjs`](gateway.mjs) | Runs on the site gateway: reads `cameras.json`, gets a token per camera from the site server, runs one FFmpeg per camera from RTSP to WHIP, and starts it again when it stops |
| [`app.mjs`](app.mjs) | The site server: camera tokens behind `GATEWAY_KEY`, tokens per role behind the passcodes, the webhook receiver and the inspection log |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the site server |
| [`public/index.html`](public/index.html) | The inspection page (`/`): a tile per camera and person, a click to enlarge, the site lead's phone camera, and the log and notes for inspectors |
| [`cameras.example.json`](cameras.example.json) | The shape of `cameras.json`: a name and an RTSP address per camera |
| [`test/site.test.mjs`](test/site.test.mjs) | Tests of the camera and role tokens, the passcodes, the signed webhooks and the log, `cameras.json`, FFmpeg's arguments and the restart |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The site server's container and the Railway and Render settings. FFmpeg is not in it: it runs on the gateway |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. On the gateway you also need FFmpeg 8.1 or later built with the `whip` muxer: check with `ffmpeg -hide_banner -muxers | grep whip`. Many distribution packages leave the muxer out, because it needs FFmpeg built with OpenSSL (`--enable-openssl`). FFmpeg 8.0.x makes DTLS certificates that the media servers refuse about half the time.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` and `cameras.json` files:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/construction-camera
   npm install
   cp .env.example .env
   cp cameras.example.json cameras.json
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `GATEWAY_KEY` and the three passcodes (12 characters or more each). In `cameras.json`, put your cameras' names and RTSP addresses, and list the same names in `CAMERAS`. Without a camera at hand, publish a test picture to a local RTSP server such as [MediaMTX](https://github.com/bluenviron/mediamtx) and point `cameras.json` at it:

   ```sh
   ffmpeg -re -f lavfi -i testsrc2=size=1920x1080:rate=25 -c:v libx264 -profile:v high -bf 2 \
     -f rtsp rtsp://127.0.0.1:8554/crane-north
   ```

4. Start the site server, and the gateway in a second terminal:

   ```sh
   npm run dev
   npm run gateway
   ```

5. Open http://localhost:3000, pick **Client**, type a name and the client passcode, and click **Join the site**: a tile per camera, each showing its picture after a few seconds. In another window join as **Inspector**; the two can hear each other if the second one is the site lead.

For the inspection log, add a webhook endpoint in the dashboard that points at `https://<your server>/webhooks/purpleume` (locally, through a tunnel such as cloudflared), and set its secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET`.

### On the site gateway

Copy `gateway.mjs`, `package.json` and your `cameras.json` to the gateway (it needs no packages), set `SERVER_URL`, `GATEWAY_KEY` and `CAMERAS_FILE`, and run it under systemd with `Restart=always`, so that a power cut on site brings the streams back without a visit. Each camera runs as its own FFmpeg: one that fails does not stop the others.

### On Railway

Create a service from this repository with the root directory `construction-camera`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `PURPLEUME_WEBHOOK_SECRET`, `GATEWAY_KEY`, the three passcodes, `SITE_ROOM`, `CAMERAS` and `TRUST_PROXY=1` in the service's variables, give it a public domain, and point the webhook endpoint at it.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `construction-camera/render.yaml`. Render asks for the secrets, the gateway key and the passcodes, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **Camera tokens.** The gateway posts `{ camera }` to `/api/camera-token` with `Authorization: Bearer <GATEWAY_KEY>`. The server accepts only names in `CAMERAS` and mints `{ room: SITE_ROOM, identity: 'cam-<name>', name: <name>, ttl: 12 hours, grants: { publish: true, subscribe: false, sources: ['camera'], message: false } }`. A camera token cannot publish sound, receive anything or send messages. WHIP checks the token when a session starts, so the gateway asks for a new one before every start of FFmpeg.
2. **FFmpeg, one per camera.** `-rtsp_transport tcp -timeout 10000000 -i <rtsp url>` (RTSP over TCP, giving up after 10 s without data), then `-an` and the encoder settings of the WHIP docs: 720p at most, 15 fps, `libx264 -profile:v baseline -bf 0 -g 30` (a keyframe every 2 s), 1000 kbit/s constant, `-f whip -pkt_size 1200 -ts_buffer_size 1048576`. The larger UDP send buffer keeps a keyframe from filling the default one, which stops FFmpeg with `UDP send blocked` a few seconds after it connects. Most IP cameras send H.264 High profile with B-frames, which WHIP refuses (`negotiation_failed`) or browsers show as stutter, so the picture is always encoded again.
3. **Restarts.** FFmpeg connects to the first ICE candidate of the server's answer only. When that one is TCP or IPv6 on an IPv4-only uplink, the session does not come up (`Could not write header`), and the gateway tries again after a second. A camera that reboots or an uplink that drops ends FFmpeg; the gateway waits 2 s, then longer each time up to 30 s, and starts again with a fresh token.
4. **Roles.** `/api/token` takes `{ role, name, passcode }`. The passcode of the role decides the grants: an inspector publishes the microphone only, the site lead the camera and the microphone, a client nothing (`publish: false`). The identity is `<role>-<random>`, and a "seat" (identity and HMAC) keeps it when the SDK reconnects. The answer also lists the camera identities, so the page shows a tile for each camera before it sends.
5. **The page.** Every subscribed video gets a tile, and a click enlarges it. The site lead's page publishes `publishCamera({ facingMode: 'environment' })`, the back camera of the phone. When a camera leaves the room its tile stays and shows "offline".
6. **The inspection log.** `POST /webhooks/purpleume` reads the raw body and checks it with `verifyWebhookRequest` before parsing it, handles each event id once, and adds `participant.joined` and `participant.left` of the site room to the log. Inspectors read it with `GET /api/log` and add notes with `POST /api/notes`.

## Before you go live

- **Your sign-in.** Replace the passcodes with your users and their role per site. Keep one room per site, and the identity of each person tied to their account, so that the log says who was there.
- **The log.** It lives in memory and is gone after a restart. Write it to your database, with the site, the person, the times and the notes, and keep it as long as your inspection records need.
- **Uplink and data caps.** Site uplinks are often 4G or 5G routers with a monthly cap. One camera at 1000 kbit/s is about 450 MB an hour. Run the overview cameras only during working hours, or start them when an inspection is booked, and lower the bitrate of cameras that only show slow progress.
- **CPU.** Each camera is a live x264 encode. A mid-range mini PC carries three or four 720p cameras at 15 fps; for more, use the gateway's hardware H.264 encoder (keep `-profile:v baseline -bf 0`) or a smaller picture for the overview cameras.
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The site router must allow outbound UDP.
- **Privacy.** Cameras on a site also see workers, neighbours and the street. Put up the signs your local law asks for, point the cameras at the work, and decide who may watch.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, GATEWAY_KEY and the three passcodes` | Put them in `.env` (or the service's variables), each 12 characters or more, and restart |
| `camera token: HTTP 403` in the gateway | The camera's name in `cameras.json` is not in the server's `CAMERAS` |
| `camera token: HTTP 401` | `GATEWAY_KEY` on the gateway differs from the server's |
| `Connection refused`, `401 Unauthorized` or `method DESCRIBE failed` for an `rtsp://` address | Check the camera's address, path, user and password; open it with `ffplay` from the gateway |
| `Unknown format 'whip'` | This FFmpeg has no whip muxer. Use FFmpeg 8.1 or later built with `--enable-openssl`, and set `FFMPEG_PATH` |
| `ssl/tls alert bad certificate` | FFmpeg 8.0.x. Use 8.1 or later |
| `UDP send blocked, please increase the buffer via -ts_buffer_size` | Keep `-ts_buffer_size 1048576` in the arguments; on Linux, raise `net.core.wmem_max` if it still appears |
| `WHIP session did not come up, trying again` over and over | The site router blocks outbound UDP |
| A tile stays "offline" | The gateway does not run that camera, or its FFmpeg keeps failing: read the gateway's log |
| The log stays empty | The webhook endpoint is missing, points elsewhere, or `PURPLEUME_WEBHOOK_SECRET` is not its secret (the server answers `400 invalid signature`) |

## Test

```sh
npm test
```

runs the tests with FFmpeg replaced and webhooks signed locally: the camera token's identity and grants and the gateway key, the grants of each role and their passcodes, the seat, the inspection log from signed and wrongly signed deliveries and retries, notes, `cameras.json`, FFmpeg's arguments and the restart after a WHIP session that did not come up. No request goes to purpleUMe and FFmpeg is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [webhooks](https://purpleume.com/docs/webhooks/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
