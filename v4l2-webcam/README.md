# Send a Linux USB webcam into a room with FFmpeg

A USB webcam on a Linux box (a front desk, a workshop, a Raspberry Pi in a greenhouse) can be in a room with no browser and nobody logged in. `webcam.mjs` runs on that computer: it asks a small token server for the camera's token, has FFmpeg open the webcam through Video4Linux2 and its microphone through ALSA, encodes them the way WebRTC viewers need (H.264 Constrained Baseline without B-frames, Opus) and publishes them over [WHIP](https://purpleume.com/docs/whip/). When the webcam is unplugged or the network drops, it starts again by itself. A viewer page shows every webcam with its sound.

**On the Pro plan, the free allowance and the beta credit cover about 275 hours a month of 2 webcams watched by 3 people during the beta** (5 participants, 720p, video not moderated), and the free allowance alone about 135 hours after it. A webcam is a participant for as long as it sends. A 1080p room needs the Business plan and costs more per minute. If your project moderates video by default, the webcams are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`webcam.mjs`](webcam.mjs) | Runs on each webcam computer: gets the camera's token, runs FFmpeg with the v4l2 and ALSA inputs and the whip muxer, and starts it again when it stops |
| [`app.mjs`](app.mjs) | The token server: camera tokens behind each computer's key in `CAMERA_KEYS`, watch-only tokens behind `VIEWER_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the token server |
| [`public/index.html`](public/index.html) | The viewer page (`/`): a tile per webcam with its sound, greyed when it stops sending |
| [`test/webcam.test.mjs`](test/webcam.test.mjs) | Tests of the camera and viewer tokens, the keys, the room class, the webcam and microphone inputs, FFmpeg's arguments and the restart, with FFmpeg replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The token server's container and the Railway and Render settings. FFmpeg is not in it: it runs on the webcam computers |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. On the webcam computer you also need FFmpeg 8.1 or later built with the `whip` muxer and the `v4l2` and `alsa` devices. Check with:

```sh
ffmpeg -hide_banner -muxers | grep whip
ffmpeg -hide_banner -devices | grep -E 'v4l2|alsa'
```

The whip muxer needs FFmpeg built with OpenSSL (`--enable-openssl`), which many distribution packages leave out, and FFmpeg 8.0.x makes DTLS certificates that the media servers refuse about half the time. The static builds of FFmpeg 8.1 for Linux have the whip muxer and v4l2, but not always ALSA: with them, use `AUDIO=pulse` under a desktop session, or build FFmpeg with `--enable-openssl --enable-libx264 --enable-libopus --enable-gpl` and the ALSA headers (`libasound2-dev`).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/v4l2-webcam
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `VIEWER_PASSCODE` of 12 characters or more. Make a key for the computer (`node -e "console.log(crypto.randomBytes(24).toString('base64url'))"`), and set `CAMERA_KEYS=front-desk=<key>`, `CAMERA=front-desk` and `CAMERA_KEY=<key>`.
4. Find the webcam and its microphone, and put them in `.env` as `VIDEO_DEVICE` and `AUDIO_DEVICE`:

   ```sh
   v4l2-ctl --list-devices                         # /dev/video0 (package v4l-utils)
   v4l2-ctl -d /dev/video0 --list-formats-ext      # MJPG 1280x720 30 fps?
   arecord -l                                      # card 1 -> AUDIO_DEVICE=plughw:1
   ```

5. Start the token server, and the webcam in a second terminal:

   ```sh
   npm run dev
   npm run webcam
   ```

   On a computer without a webcam, `VIDEO=test AUDIO=test npm run webcam` sends a test picture and a tone.

6. Open http://localhost:3000 and type the viewer passcode: the webcam appears in its tile after a few seconds, with its sound. Stop it with Ctrl+C: the tile turns grey at once.

### On the webcam computers

Copy `webcam.mjs` and `package.json` to each computer (it needs no packages), set `SERVER_URL`, `CAMERA`, `CAMERA_KEY`, `VIDEO_DEVICE` and `AUDIO_DEVICE`, and run it as a systemd service so that it starts at boot and after a crash:

```ini
# /etc/systemd/system/v4l2-webcam.service
[Unit]
Description=USB webcam to purpleUMe
Wants=network-online.target
After=network-online.target

[Service]
User=webcam
SupplementaryGroups=video audio
WorkingDirectory=/opt/v4l2-webcam
EnvironmentFile=/opt/v4l2-webcam/camera.env
ExecStart=/usr/bin/node webcam.mjs
KillSignal=SIGINT
Restart=always

[Install]
WantedBy=multi-user.target
```

`camera.env` holds the settings and the key, readable by that user only. `KillSignal=SIGINT` lets FFmpeg end its session with `DELETE` when the service stops. Device numbers can change between boots when there are several cameras: use the stable name under `/dev/v4l/by-id/` as `VIDEO_DEVICE`, and the card's name (`plughw:CARD=C920`) as `AUDIO_DEVICE`.

### On Railway

Create a service from this repository with the root directory `v4l2-webcam`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `CAMERA_KEYS`, `VIEWER_PASSCODE`, `ROOM`, `MAX_RESOLUTION` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Use that domain as `SERVER_URL` on the webcam computers.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `v4l2-webcam/render.yaml`. Render asks for the secret, the camera keys and the passcode, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **The camera token.** A computer posts `{ camera }` to `/api/camera-token` with `Authorization: Bearer <CAMERA_KEY>`. The server looks up that camera's key in `CAMERA_KEYS`, compares it in constant time, and mints `{ room: ROOM, identity: 'webcam-<camera>', name: <camera>, ttl: 12 hours, maxResolution, grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false } }`. The answer also carries the picture size and the bitrate of the room class: 1280x720 at 1500 kbit/s, or 1920x1080 at 3000 kbit/s with `MAX_RESOLUTION=1080p` (Business plan and up).
2. **The webcam.** `-f v4l2 -input_format mjpeg -video_size 1280x720 -framerate 30 -i /dev/video0`. Most USB webcams give 720p at 30 fps only as MJPEG; raw `yuyv422` at that size often runs at 10 fps or less over USB 2. `-ts mono2abs` puts the frames on the wall clock, which is the clock of the ALSA input, so the picture and the sound stay together.
3. **The microphone.** `-f alsa -i <AUDIO_DEVICE>`, or `-f pulse` under a desktop session, resampled to 48 kHz stereo and encoded with `libopus`. `AUDIO=none` sends the picture alone.
4. **The encoding.** The picture is fitted to the class without stretching, then `libx264 -profile:v baseline -bf 0 -g 30` (a keyframe every second) at a constant bitrate, and `-f whip -pkt_size 1200 -ts_buffer_size 1048576 -authorization <token> https://global.rtc.purpleume.com/whip`. The packet size keeps RTP packets within what the media servers forward; the larger UDP buffer keeps a keyframe from stopping FFmpeg with `UDP send blocked`.
5. **Restarts.** FFmpeg connects to the first ICE candidate of the server's answer only. When that candidate is TCP, or IPv6 on a network without it, the session does not come up (`Could not write header`) and `webcam.mjs` tries again after a second. An unplugged webcam or a lost network ends FFmpeg; it waits 2 s, then longer each time up to 30 s, and starts again with a fresh token. Ctrl+C or `SIGTERM` sends FFmpeg `SIGINT`, and FFmpeg ends its session with `DELETE`.

## Before you go live

- **Who is on camera.** A webcam that runs unattended films whoever passes. Tell the people in the room, put up a sign where the law asks for one, and decide who may watch.
- **Keys.** Give every computer its own key, keep it in the service's settings and not in shared images, and remove a camera from `CAMERA_KEYS` to cut it off at its next start. To cut off a stream that runs, remove the participant with the REST API.
- **Your sign-in.** Replace the viewer passcode with your sign-in.
- **CPU.** x264 at 720p30 takes a large share of a small board's CPU. On a small board, lower `FPS` to 15, or use the board's H.264 encoder (`-c:v h264_v4l2m2m` on a Raspberry Pi 4, with the same profile, B-frame and keyframe settings).
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The computer must be allowed to send UDP to the internet.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, CAMERA_KEYS ...` | Put them in `.env` (or the service's variables): camera keys of 16 characters or more, the passcode of 12 or more, and `MAX_RESOLUTION` `720p` or `1080p` |
| `camera token: HTTP 401` | `CAMERA` is not in the server's `CAMERA_KEYS`, or `CAMERA_KEY` differs from the key there |
| `Unknown format 'whip'` | This FFmpeg has no whip muxer. Use FFmpeg 8.1 or later built with `--enable-openssl`, and set `FFMPEG_PATH` |
| `Unknown input format: 'alsa'` | This FFmpeg was built without ALSA. Use `AUDIO=pulse` under a desktop session, `AUDIO=none`, or an FFmpeg with ALSA |
| `/dev/video0: No such file or directory` or `Permission denied` | The webcam is another node (`v4l2-ctl --list-devices`), or the user is not in the `video` group |
| `Device or resource busy` | Another program has the webcam open (a desktop camera app, a second copy of this script) |
| `The V4L2 driver changed the video from 1280x720 to ...` or a low frame rate | The webcam does not offer that size in that format: check `v4l2-ctl --list-formats-ext`, and try `INPUT_FORMAT=mjpeg` |
| `cannot open audio device hw:1 (Device or resource busy)` | Use `plughw:1` (it converts the sample format) or the card's name; under a desktop session, `AUDIO=pulse` |
| The sound drifts away from the picture | The webcam's clock and the microphone's differ. Keep `-ts mono2abs`, and use the webcam's own microphone rather than another card |
| `ssl/tls alert bad certificate` | FFmpeg 8.0.x. Use 8.1 or later |
| `WHIP session did not come up, trying again` over and over | The computer cannot send UDP to the internet |

## Test

```sh
npm test
```

runs the tests with FFmpeg replaced: the camera tokens with their identities, grants and keys, the viewer tokens, the same `maxResolution` for both, the 720p and 1080p settings, the webcam and microphone inputs, FFmpeg's arguments with and without sound, and the quick restart after a WHIP session that did not come up. No request goes to purpleUMe and FFmpeg is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [pricing](https://purpleume.com/pricing/).
