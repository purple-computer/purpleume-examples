# Send a camera or a test source with GStreamer whipsink

GStreamer can capture almost anything, and its `whipsink` element publishes a pipeline into a room over [WHIP](https://purpleume.com/docs/whip/). This sample is the part you put on a device: `publish.mjs` asks a small token server for the device's token, builds a `gst-launch-1.0` pipeline from a test pattern, a Linux (V4L2) camera, a Raspberry Pi camera, a macOS or a Windows camera, encodes it the way WebRTC viewers need (H.264 Constrained Baseline without B-frames, or VP8, and Opus), and starts it again when it stops. A viewer page shows every device in its own tile.

**On the Pro plan, the free allowance and the beta credit cover about 275 hours a month of one device watched by 4 people during the beta** (5 participants, 720p, video not moderated), and the free allowance alone about 135 hours after it. A device is a participant for as long as it sends. A 1080p room needs the Business plan and costs more per minute. If your project moderates video by default, the devices' video is moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`publish.mjs`](publish.mjs) | Runs on each device: gets the device's token, builds the GStreamer pipeline for `SOURCE`, `AUDIO` and `ENCODER`, runs `gst-launch-1.0` with `whipsink`, and starts it again when it stops |
| [`app.mjs`](app.mjs) | The token server: device tokens behind each device's key in `DEVICE_KEYS`, watch-only tokens behind `VIEWER_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the token server |
| [`public/index.html`](public/index.html) | The viewer page (`/`): a tile per device, greyed when the device stops sending |
| [`test/whip.test.mjs`](test/whip.test.mjs) | Tests of the device and viewer tokens, the keys, the room class, every source, the pipeline and the restart, with GStreamer replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The token server's container and the Railway and Render settings. GStreamer is not in it: it runs on the devices |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and GStreamer 1.24 or later with the `whipsink` element on the device. `whipsink` is in the WebRTC plugin of the GStreamer Rust plugins (gst-plugins-rs). Check with:

```sh
gst-inspect-1.0 whipsink
```

| System | How to get it |
| --- | --- |
| Windows, macOS | The official GStreamer installers include the Rust plugins. With Python, `pip install gstreamer-bundle` installs GStreamer 1.28 with them, `gst-launch-1.0` included |
| Debian, Ubuntu, Raspberry Pi OS | `sudo apt install gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-plugins-ugly gstreamer1.0-x gstreamer1.0-nice` for the rest of the pipeline. The distribution packages leave the WebRTC plugin of gst-plugins-rs out: build it with [cargo-c](https://github.com/lu-zero/cargo-c) (`cargo cinstall -p gst-plugin-webrtc --release`) from the gst-plugins-rs branch of your GStreamer version, with `libgstreamer-plugins-bad1.0-dev` and `libssl-dev` installed, and add the output folder to `GST_PLUGIN_PATH` |

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/gstreamer-whip
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `VIEWER_PASSCODE` of 12 characters or more. Make a key for your device (`node -e "console.log(crypto.randomBytes(24).toString('base64url'))"`), and set `DEVICE_KEYS=lab-pi=<key>`, `DEVICE=lab-pi` and `DEVICE_KEY=<key>`.
4. Start the token server, and the pipeline in a second terminal:

   ```sh
   npm run dev
   npm run publish-device
   ```

   `SOURCE=test` and `AUDIO=test` send a moving ball with the time and the device name on it, and a 440 Hz tone.

5. Open http://localhost:3000 and type the viewer passcode: the test pattern appears in the device's tile after a few seconds. Stop the pipeline with Ctrl+C: the tile turns grey.

### On the devices

Copy `publish.mjs` and `package.json` to each device (it needs no packages), and set `SERVER_URL`, `DEVICE`, `DEVICE_KEY`, then the source:

| Device | `SOURCE` | `VIDEO_DEVICE` | `AUDIO` |
| --- | --- | --- | --- |
| Linux with a USB camera | `v4l2` | `/dev/video0` (`v4l2-ctl --list-devices` lists them) | `alsa` with `AUDIO_DEVICE=hw:1` (`arecord -l` lists them), or `none` |
| Raspberry Pi with a camera module | `libcamera` (needs `gstreamer1.0-libcamera`) | | `alsa` or `none` |
| macOS | `avf` | the camera index, `0` | `auto` |
| Windows | `mf` | | `auto` |
| A CI job or a load trial | `test` | | `test` |

On a Linux device, run it as a systemd service so that it starts at boot and after a crash:

```ini
# /etc/systemd/system/gstreamer-whip.service
[Unit]
Description=GStreamer WHIP publisher
Wants=network-online.target
After=network-online.target

[Service]
User=pi
SupplementaryGroups=video audio
WorkingDirectory=/opt/gstreamer-whip
EnvironmentFile=/opt/gstreamer-whip/device.env
ExecStart=/usr/bin/node publish.mjs
KillSignal=SIGINT
Restart=always

[Install]
WantedBy=multi-user.target
```

`device.env` holds `SERVER_URL`, `DEVICE`, `DEVICE_KEY`, `SOURCE` and the rest, readable by that user only. `KillSignal=SIGINT` lets the pipeline end its session with `DELETE` when the service stops.

### On Railway

Create a service from this repository with the root directory `gstreamer-whip`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `DEVICE_KEYS`, `VIEWER_PASSCODE`, `ROOM`, `MAX_RESOLUTION` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Use that domain as `SERVER_URL` on the devices.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `gstreamer-whip/render.yaml`. Render asks for the secret, the device keys and the passcode, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **The device token.** A device posts `{ device }` to `/api/device-token` with `Authorization: Bearer <DEVICE_KEY>`. The server looks up that device's key in `DEVICE_KEYS`, compares it in constant time, and mints `{ room: ROOM, identity: 'gst-<device>', name: <device>, ttl: 12 hours, maxResolution, grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false } }`. WHIP publishes the video as the `camera` source and the sound as the `microphone` source. The answer also carries the picture size and the bitrate of the room class: 1280x720 at 1500 kbit/s, or 1920x1080 at 3000 kbit/s with `MAX_RESOLUTION=1080p` (Business plan and up).
2. **The source.** Each source ends in raw video of the room's size and frame rate: `videotestsrc` with `clockoverlay`, `v4l2src` through `decodebin` (a camera that sends MJPEG or raw frames), `libcamerasrc`, `avfvideosrc` or `mfvideosrc`, then `videoconvert ! videoscale ! videorate` and the caps.
3. **The encoding.** `x264enc tune=zerolatency bframes=0 key-int-max=<fps>` (a keyframe every second) at the class's bitrate, then the caps `video/x-h264,profile=constrained-baseline`, which make x264 produce what browsers decode. `rtph264pay mtu=1200` keeps RTP packets within what the media servers forward. With `ENCODER=vp8`, `vp8enc deadline=1` in constant bitrate and `rtpvp8pay`. The sound is resampled to 48 kHz stereo and encoded with `opusenc`.
4. **whipsink.** `whip.sink_0` takes the video and `whip.sink_1` the sound; `whipsink use-link-headers=true whip-endpoint=https://global.rtc.purpleume.com/whip auth-token=<token>` posts the offer with the token as its bearer, and takes the STUN and TURN servers from the `Link` headers of the answer. The device appears in the room as `gst-<device>` and the viewer page subscribes to it like to any participant.
5. **Restarts.** When `gst-launch-1.0` ends (a camera unplugged, the network, a refused session), `publish.mjs` logs its `ERROR` line, waits 2 s, then longer each time up to 30 s, and starts again with a fresh token. Ctrl+C or `SIGTERM` sends `gst-launch-1.0 -e` `SIGINT`: the pipeline sends end-of-stream and whipsink ends its session with `DELETE`, so the tile turns grey at once. A device that loses its network is removed by the server about 25 s later.

GStreamer 1.28 prints that `whipsink` is deprecated in favour of `whipclientsink`. `whipclientsink` chooses and drives the encoder itself, so the profile, the B-frames and the packet size are not under your control; `whipsink` takes the stream you encoded, which is what the media servers check.

## Before you go live

- **Keys.** Give every device its own key, keep it in the device's service settings and not in shared images, and remove a device from `DEVICE_KEYS` to cut it off at its next start. To cut off a stream that runs, remove the participant with the REST API.
- **Your sign-in.** Replace the viewer passcode with your sign-in, and with several sites, give each its own room.
- **Load trials and CI.** Every pipeline is a participant: it counts toward the room size (10 on the Free plan, 25 on Pro, 100 on Business) and the usage. Give each test publisher its own `DEVICE` id, keep trials short, and run them in a separate project.
- **Hardware encoders.** On a Raspberry Pi or a Jetson, x264 at 720p uses a large share of the CPU. Replace the `x264enc` element with the board's H.264 encoder (`v4l2h264enc` on a Raspberry Pi, `nvv4l2h264enc` on a Jetson) set to the baseline profile, no B-frames and a keyframe every second, and keep `rtph264pay mtu=1200`.
- **Network.** With `use-link-headers=true`, whipsink relays through the TURN servers of the answer when direct UDP is blocked. Without that property it only tries direct paths.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, DEVICE_KEYS ...` | Put them in `.env` (or the service's variables): device keys of 16 characters or more, the passcode of 12 or more, and `MAX_RESOLUTION` `720p` or `1080p` |
| `device token: HTTP 401` | `DEVICE` is not in the server's `DEVICE_KEYS`, or `DEVICE_KEY` differs from the key there |
| `could not start gst-launch-1.0` | GStreamer is not on the `PATH`: install it, or set `GST_LAUNCH` to the full path of `gst-launch-1.0` |
| `no element "whipsink"` | The WebRTC plugin of gst-plugins-rs is missing: see the table under **Run it**, and check with `gst-inspect-1.0 whipsink` |
| `no element "clockoverlay"` | Install the Pango plugin (`gstreamer1.0-x` on Debian and Ubuntu) |
| `no element "x264enc"` | Install the "ugly" plugins, or set `ENCODER=vp8` |
| `Could not open device` or `Device '/dev/video0' is busy` with `SOURCE=v4l2` | Another program uses the camera, the node is another one (`v4l2-ctl --list-devices`), or the user is not in the `video` group |
| `not-negotiated` | The camera cannot give the room's size or frame rate: set `FPS` to one it supports (`v4l2-ctl --list-formats-ext`) |
| The tile stays grey, the device logs nothing | The pipeline runs but the session did not come up: run it once with `GST_DEBUG=whipsink:5,webrtcbin:4` in the environment to see the WHIP exchange |
| Sound but no picture | The video is not Constrained Baseline H.264 or VP8, or its packets are larger than 1200 bytes. Keep the caps after `x264enc` and `mtu=1200` |

## Test

```sh
npm test
```

runs the tests with GStreamer replaced: the device tokens with their identities, grants and keys, the viewer tokens, the same `maxResolution` for both, the 720p and 1080p settings, every source and sound, the H.264 and VP8 pipelines, and the restart after a pipeline that stopped. No request goes to purpleUMe and GStreamer is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [WHEP playback](https://purpleume.com/docs/whep/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [pricing](https://purpleume.com/pricing/).
