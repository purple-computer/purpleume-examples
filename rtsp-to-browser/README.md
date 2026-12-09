# RTSP IP cameras in the browser, with FFmpeg and WHIP

Browsers cannot play RTSP, and most IP cameras speak nothing else. A small gateway on the cameras' network pulls each camera's RTSP stream with FFmpeg, encodes it again as H.264 Constrained Baseline, and publishes it into the site's room over [WHIP](https://purpleume.com/docs/whip/), one participant per camera (`cam-front-door`). A viewer page with the Web SDK shows every camera of the site in a tile, live or offline. The site server mints the tokens: the gateway's behind a key, the viewers' behind a passcode; the cameras' RTSP addresses and passwords never leave the gateway.

**Each camera is one participant in the room, and so is each viewer: at 720p that is $0.072 an hour each.** A camera watched around the clock by nobody costs $0.072 an hour, about $53 a month; with moderation, add its price per moderated hour. On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 participant-hours a month during the beta. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`gateway.mjs`](gateway.mjs) | Runs next to the cameras: `fetchCameraToken()` asks the site server for a camera's token, `ffmpegArgs()` pulls RTSP and sends WHIP, `Camera` starts FFmpeg again after every drop |
| [`app.mjs`](app.mjs) | The site server: `POST /api/camera-token` (gateway key), `POST /api/viewer-token` (viewer passcode), the page, `GET /healthz` |
| [`server.mjs`](server.mjs) | Starts the site server with the settings from the environment |
| [`public/index.html`](public/index.html) | The viewer page: the Web SDK from a CDN, one tile per camera |
| [`test/rtsp.test.mjs`](test/rtsp.test.mjs) | Tests of the tokens, the passcode and key, the FFmpeg command, the passwords kept out of the log, and the restarts |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The site server's image and the settings for Railway and Render; the gateway is not in it |

## Run it

You need Node.js 20.6 or later and a purpleUMe account; on the gateway, [FFmpeg 8.1](https://ffmpeg.org/download.html) or later (the first with the `whip` muxer) with libx264. You also need a camera's RTSP address: check it first with `ffplay -rtsp_transport tcp rtsp://user:pass@192.168.1.20:554/stream1`. Without a camera, [MediaMTX](https://github.com/bluenviron/mediamtx) and FFmpeg's test picture stand in for one (below).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rtsp-to-browser
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `GATEWAY_KEY` and a `VIEWER_PASSCODE` of at least 12 characters each, the ids of your cameras in `CAMERAS`, and for the gateway each camera's address in `CAMERA_URLS`, for example `front-door=rtsp://user:pass@192.168.1.20:554/stream1`.
4. Start the site server:

   ```sh
   npm run dev
   ```

5. In a second terminal (on the machine that can reach the cameras), start the gateway:

   ```sh
   npm run gateway
   ```

6. Open http://localhost:3000, type a name and the viewer passcode, and click **Watch**. Each camera's tile turns `live` a second or two after its FFmpeg has connected; a camera without a gateway stays `offline`.

To try it without a camera, run MediaMTX with its default settings and send FFmpeg's test picture to it, then set `CAMERA_URLS=front-door=rtsp://127.0.0.1:8554/front-door`:

```sh
./mediamtx &
ffmpeg -re -f lavfi -i testsrc2=size=1920x1080:rate=25 -c:v libx264 -profile:v high -bf 2 \
  -f rtsp -rtsp_transport tcp rtsp://127.0.0.1:8554/front-door
```

| Variable | Where | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | server | API key secret; signs the tokens on the server |
| `GATEWAY_KEY` | both | 12 or more characters; the gateway sends it for the cameras' tokens |
| `VIEWER_PASSCODE` | server | 12 or more characters; the viewer page asks for it |
| `SITE_ROOM` | server | The site's room (`site-main`) |
| `CAMERAS` | server | The ids of the site's cameras, `front-door,parking` (a-z, 0-9, `-`) |
| `TRUST_PROXY` | server | `1` behind a proxy that sets `X-Forwarded-For` (Render and Railway do) |
| `SERVER_URL` | gateway | The site server's address |
| `CAMERA_URLS` | gateway | `id=rtsp://...` for each camera, separated by `;` |
| `FPS`, `BITRATE` | gateway | Frames per second (15) and bitrate (`1200k`) sent per camera |
| `FFMPEG_PATH` | gateway | FFmpeg 8.1 or later; `ffmpeg` on the PATH when empty |

## How it works

1. **The camera's token.** For each camera in `CAMERA_URLS`, the gateway calls `POST /api/camera-token` with `Authorization: Bearer <GATEWAY_KEY>` and the camera's id. The site server checks the key and that the id is one of `CAMERAS`, and mints a token with `new AccessToken({ apiSecret }).mint(...)` for the identity `cam-<id>`, with the grants written out: publish the `camera` source only, receive nothing, no messages. It lives 12 hours; the gateway asks for a new one every time FFmpeg starts. Only the id travels: the RTSP address and its password stay on the gateway.
2. **RTSP in.** FFmpeg reads the camera over TCP (`-rtsp_transport tcp`), which avoids lost packets on a busy network. `-timeout 5000000` ends FFmpeg 5 seconds after the camera stops sending.
3. **Encoding again.** Cameras send H.264 with B-frames and a High profile, or H.265, which not every browser decodes and WHIP does not take. FFmpeg encodes H.264 Constrained Baseline without B-frames (`-profile:v baseline -bf 0`), at most 720p, 15 frames a second, a keyframe every second so a new viewer sees a picture at once, at a steady bitrate ([`ffmpegArgs()`](gateway.mjs)). The camera's sound is dropped.
4. **WHIP out.** FFmpeg's `whip` muxer posts its offer to `https://global.rtc.purpleume.com/whip` with the token, and sends the picture into the site's room as the participant `cam-<id>`. `-ts_buffer_size 1048576` gives it a larger send buffer, which keeps FFmpeg 8.1's whip from stopping with `UDP send blocked`.
5. **Restarts.** `Camera` in [`gateway.mjs`](gateway.mjs) runs FFmpeg, and when it ends (the camera rebooted, the network dropped, the room was closed) starts it again with a fresh token. A camera that keeps failing is tried less and less often, up to once a minute; one that streamed for a while is tried again at once. The log shows the camera's address without its user name and password.
6. **The viewer's token.** The page sends a name and the passcode to `POST /api/viewer-token`. The token's grants: receive only, no publishing, no messages. The answer also lists the site's cameras, so the page draws a tile for each, offline until its participant shows up.
7. **Watching.** The page connects with `Room.connect(token, { getToken })`. `trackSubscribed` from `cam-<id>` puts the picture into that camera's tile; `participantLeft` turns it offline. The SDK picks up a camera that comes back by itself.

## Deploy it

The site server runs on any container host; the gateway runs on the cameras' network (a small Linux box, a Raspberry Pi 5 for one or two cameras) and needs outgoing connections only.

- **Railway.** Create a service from this repository with the root directory `rtsp-to-browser`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `GATEWAY_KEY`, `VIEWER_PASSCODE`, `SITE_ROOM`, `CAMERAS` and `TRUST_PROXY=1`, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `rtsp-to-browser/render.yaml`. It asks for the secrets.
- **The gateway.** Copy the folder to the gateway, `npm ci --omit=dev`, set `SERVER_URL` to the site server's public address, `GATEWAY_KEY` and `CAMERA_URLS`, and run `node --env-file=.env gateway.mjs` under systemd with `Restart=always`.

## Before you go live

- **Your sign-in.** The viewer passcode and the gateway key stand in for your accounts and devices. In your app, check who is signed in and which sites they may watch before you mint a viewer token, and give each gateway its own key so that one can be revoked.
- **Billing never stops.** A camera is a participant for as long as its gateway runs, around the clock, also when nobody watches. To pay only while someone watches, start the camera's FFmpeg when the first viewer asks for a token and stop it a while after the last one leaves (the `participant.left` [webhook](https://purpleume.com/docs/webhooks/) tells your server).
- **CPU.** Each camera costs one FFmpeg encoding 720p, about half a core of a small machine. For many cameras, use a hardware encoder (`h264_v4l2m2m` on a Raspberry Pi, `h264_vaapi`, `h264_nvenc`) in `ffmpegArgs()`, and keep the profile Constrained Baseline.
- **Bandwidth.** Each camera sends `BITRATE` up from the site, all the time. The camera's own second stream (often `stream2`, 640x360) is a lighter source when the main stream is more than you need.
- **The cameras' passwords.** `CAMERA_URLS` holds them. Keep `.env` on the gateway readable only by its user, and put the cameras on a network that only the gateway can reach.
- **Room size.** Every camera and every viewer counts towards the room's limit (10 participants on the Free plan, 25 on Pro, 100 on Business). For more, give each group of cameras its own room.
- **Moderation.** Video in the room is moderated like any camera when moderation is on for your project; a flagged camera is blurred or blocked for viewers according to your settings.
- **Sound.** The camera's microphone is dropped. To send it, add `-map 0:a:0 -c:a libopus -ar 48000` to `ffmpegArgs()` and `microphone` to `CAMERA_GRANTS`.

## If it does not work

| What you see | What to do |
| --- | --- |
| The API answers `Set PURPLEUME_API_SECRET, CAMERAS, GATEWAY_KEY and VIEWER_PASSCODE ...` | Set them on the site server (12 characters or more for the key and the passcode) and restart |
| `camera token for x: HTTP 401` | `GATEWAY_KEY` differs between the gateway and the site server |
| `camera token for x: HTTP 404` | The id is in `CAMERA_URLS` but not in the server's `CAMERAS` |
| `ffmpeg exited with ...: Connection refused` or `401 Unauthorized` | The camera's address, port or password is wrong; try it with `ffplay -rtsp_transport tcp` |
| `Unknown output format: 'whip'` | This FFmpeg is older than 8.1; install a newer one or set `FFMPEG_PATH` |
| `UDP send blocked, please increase the buffer via -ts_buffer_size` | Keep `-ts_buffer_size 1048576` in `ffmpegArgs()`; on Linux, raise `net.core.wmem_max` if it still appears |
| `Could not write header` | The WHIP session did not come up; the gateway tries again. If it keeps failing, the network blocks outgoing UDP |
| The tile stays `offline` while the gateway runs | Check that `SITE_ROOM` and the API key project are the same on the server, and that the camera's id matches |
| The picture is late or stutters | Lower `FPS` or `BITRATE`, or use the camera's second stream |
| `wrong passcode` | Type the viewer passcode again |

## Test

```sh
npm test
```

runs the tests of the site server (the page, the camera token only with the gateway key and a known camera id, its grants, the viewer's watch-only token and the list of cameras, the answer without settings), the camera list and addresses, the passwords kept out of the log, the FFmpeg command (RTSP over TCP, Constrained Baseline without B-frames, the WHIP output), the request for the camera's token, and the restart with a fresh token. They need neither FFmpeg, a camera nor a purpleUMe account.

More: [WHIP](https://purpleume.com/docs/whip/), [Web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
