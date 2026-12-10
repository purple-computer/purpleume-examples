# Play a room on a screen with GStreamer WHEP

A lobby screen, a kiosk or a monitor in a workshop needs to show a live camera, and a full browser is a lot to keep running on a small board. This sample plays a room with GStreamer instead: `play.mjs` runs on the screen's computer, asks a small token server for the screen's token, and has `gst-launch-1.0` play the room over [WHEP](https://purpleume.com/docs/whep/) with `whepclientsrc`, decode it and draw it straight to the display (a window, or the display itself with no desktop). The token server also serves a camera page: whoever opens it with the passcode is on the stage, and every screen shows them.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours a month of one camera shown on 3 screens during the beta** (4 participants, 720p, video not moderated), and the free allowance alone about 170 hours after it. Every screen is a participant for as long as it plays. If your project moderates video by default, the camera is moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`play.mjs`](play.mjs) | Runs on each screen: gets the screen's token and WHEP address, runs `gst-launch-1.0` with `whepclientsrc` and the sinks of `VIDEO_SINK` and `AUDIO_SINK`, and starts it again when it stops |
| [`app.mjs`](app.mjs) | The token server: watch-only screen tokens behind each screen's key in `SCREEN_KEYS`, the stage's token behind `CAMERA_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the token server |
| [`public/index.html`](public/index.html) | The camera page (`/`): publishes the camera and the microphone as the stage, and lists which screens are playing |
| [`test/whep.test.mjs`](test/whep.test.mjs) | Tests of the screen and camera tokens, the keys, the WHEP address, the pipeline for every sink and the restart, with GStreamer replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The token server's container and the Railway and Render settings. GStreamer is not in it: it runs on the screens |

## Run it

You need Node.js 20.6 or later, a purpleUMe account, and GStreamer 1.24 or later with the `whepclientsrc` element on the screen's computer. `whepclientsrc` is in the WebRTC plugin of the GStreamer Rust plugins (gst-plugins-rs). Check with:

```sh
gst-inspect-1.0 whepclientsrc
```

| System | How to get it |
| --- | --- |
| Windows, macOS | The official GStreamer installers include the Rust plugins. With Python, `pip install gstreamer-bundle` installs GStreamer 1.28 with them, `gst-launch-1.0` included |
| Debian, Ubuntu, Raspberry Pi OS | `sudo apt install gstreamer1.0-tools gstreamer1.0-plugins-base gstreamer1.0-plugins-good gstreamer1.0-plugins-bad gstreamer1.0-libav gstreamer1.0-nice gstreamer1.0-alsa` for decoding and drawing. The distribution packages leave the WebRTC plugin of gst-plugins-rs out: build it with [cargo-c](https://github.com/lu-zero/cargo-c) (`cargo cinstall -p gst-plugin-webrtc --release`) from the gst-plugins-rs branch of your GStreamer version, with `libgstreamer-plugins-bad1.0-dev` and `libssl-dev` installed, and add the output folder to `GST_PLUGIN_PATH` |

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/gstreamer-whep
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `CAMERA_PASSCODE` of 12 characters or more. Make a key for your screen (`node -e "console.log(crypto.randomBytes(24).toString('base64url'))"`), and set `SCREEN_KEYS=lobby=<key>`, `SCREEN=lobby` and `SCREEN_KEY=<key>`.
4. Start the token server, and the player in a second terminal:

   ```sh
   npm run dev
   npm run play
   ```

   The player waits: nobody is on the stage yet.

5. Open http://localhost:3000, type the camera passcode and click **Go on stage**. A window opens with your camera after a few seconds, with the sound, and the camera page marks `lobby` as playing. Click **Leave the stage**: the picture stops, and comes back by itself when you go on stage again.

### On the screens

Copy `play.mjs` and `package.json` to each screen's computer (it needs no packages), and set `SERVER_URL`, `SCREEN`, `SCREEN_KEY`, then where the picture goes:

| Screen | `VIDEO_SINK` | `AUDIO_SINK` |
| --- | --- | --- |
| A desktop session (a mini PC, a laptop) | `auto` (a window) | `auto` |
| A Raspberry Pi or another board with no desktop (Raspberry Pi OS Lite) | `kms` (the display itself; the user needs the `video` group) | `alsa`, or `none` for a silent screen |
| A kiosk compositor such as cage | `wayland` (full screen) | `auto` |
| A check on a machine with no display | `fake` | `none` |

Run it as a systemd service, so that the screen starts playing at boot and after a crash:

```ini
# /etc/systemd/system/gstreamer-whep.service
[Unit]
Description=Lobby screen
Wants=network-online.target
After=network-online.target

[Service]
User=pi
SupplementaryGroups=video audio render
WorkingDirectory=/opt/gstreamer-whep
EnvironmentFile=/opt/gstreamer-whep/screen.env
ExecStart=/usr/bin/node play.mjs
KillSignal=SIGINT
Restart=always

[Install]
WantedBy=multi-user.target
```

`screen.env` holds `SERVER_URL`, `SCREEN`, `SCREEN_KEY`, `VIDEO_SINK=kms` and `AUDIO_SINK`, readable by that user only.

### On Railway

Create a service from this repository with the root directory `gstreamer-whep`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `SCREEN_KEYS`, `CAMERA_PASSCODE`, `ROOM`, `STAGE_IDENTITY` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Use that domain as `SERVER_URL` on the screens.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `gstreamer-whep/render.yaml`. Render asks for the secret, the screen keys and the passcode, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **The screen token.** A screen posts `{ screen }` to `/api/screen-token` with `Authorization: Bearer <SCREEN_KEY>`. The server looks up that screen's key in `SCREEN_KEYS`, compares it in constant time, and mints `{ room: ROOM, identity: 'screen-<screen>', ttl: 600, grants: { publish: false, subscribe: true, sources: [], message: false } }`. `publish: false` keeps the token from being used to send. The token is checked only when a session starts, and `play.mjs` asks for a new one on every start, so 10 minutes is enough. Every screen has its own identity: a second session with the same identity would end the first.
2. **The WHEP address.** The answer carries `https://global.rtc.purpleume.com/whep?identity=stage&source=camera&source=microphone`. The query makes the screen play the stage's camera and microphone only, whoever else joins the room.
3. **The pipeline.** `whepclientsrc signaller::whep-endpoint=<address> signaller::auth-token=<token>` posts an offer for VP8 or H.264 video and Opus sound, decodes what arrives with the decoders GStreamer ranks highest (the board's hardware decoder when its plugin is installed), and adds the pads `video_0` and `audio_0` when the stage's tracks start. `videoconvert ! videoscale` feed the video sink, `audioconvert ! audioresample` the audio sink. `stun-server=stun://127.0.0.1:9`, an address where nothing listens, keeps it from asking a public STUN server: playback does not need one.
4. **Nobody on the stage.** The session waits. When the camera page goes on stage, the picture starts by itself within about a quarter of a second, with no new offer. When the stage leaves, the picture stops and the session waits again.
5. **Restarts.** When `gst-launch-1.0` ends (the network, a media node restarted for maintenance, a refused session), `play.mjs` logs its `ERROR` line, waits 2 s, then longer each time up to 30 s, and starts again with a fresh token. A screen the server does not know (`HTTP 401`) waits 30 s between attempts. Ctrl+C or `SIGTERM` stops `gst-launch-1.0` with `SIGINT`, and the session ends.
6. **The camera page.** `/api/camera-token` checks the passcode and mints a token for the identity `STAGE_IDENTITY` that publishes a camera and a microphone. The page lists the screens the server knows and marks those in the room (`participantJoined`, `participantLeft`).

## Before you go live

- **Keys.** Give every screen its own key, keep it in the screen's service settings, and remove a screen from `SCREEN_KEYS` to cut it off at its next start. To cut off a screen that plays, remove the participant with the REST API.
- **Who is on the stage.** Replace the camera passcode with your sign-in. The stage is one identity: a second camera page replaces the first. For a stage fed by OBS or an encoder instead of a browser, give the encoder a WHIP token for the identity `STAGE_IDENTITY`.
- **Moderation.** When moderation blurs a camera, the SDKs blur it on the viewer's screen. A WHEP player cannot, so the screens show no video from that camera for as long as it is flagged, and the sound continues.
- **Decoding on a small board.** A Raspberry Pi 4 decodes H.264 in hardware when the V4L2 decoders of GStreamer are installed; a Raspberry Pi 5 has no H.264 decoder and decodes in software, which is enough for 720p. Check which decoder plays with `GST_DEBUG=decodebin3:4` in the environment.
- **Simulcast.** If the camera sends several layers (the browser SDK can, OBS can), each screen gets the one its connection carries. With a single layer, a screen on a slow link gets a paused picture rather than a smaller one.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, SCREEN_KEYS ...` | Put them in `.env` (or the service's variables): screen keys of 16 characters or more, the passcode of 12 or more, and a `STAGE_IDENTITY` of letters, digits and `_ . : -` |
| `screen token: HTTP 401` | `SCREEN` is not in the server's `SCREEN_KEYS`, or `SCREEN_KEY` differs from the key there |
| `could not start gst-launch-1.0` | GStreamer is not on the `PATH`: install it, or set `GST_LAUNCH` to the full path of `gst-launch-1.0` |
| `no element "whepclientsrc"` | The WebRTC plugin of gst-plugins-rs is missing: see the table under **Run it** |
| The camera page marks the screen as playing, but no picture | Nobody is on the stage, or the stage publishes no camera. Check `STAGE_IDENTITY` on the server and go on stage from the camera page |
| `kmssink` fails with `Could not open DRM module` or `busy` | A desktop holds the display. Use `VIDEO_SINK=auto` under the desktop, or boot without it; check that the user is in the `video` group |
| A second or so of damaged picture after the stage comes back | GStreamer shows VP8 pictures before the next clean keyframe. It clears by itself |
| The first screen stops when another one starts | Both use the same `SCREEN` id. Give every screen its own id and key |

## Test

```sh
npm test
```

runs the tests with GStreamer replaced: the screen tokens with their identities, grants, lifetime and keys, the WHEP address with the stage's identity and sources, the camera token behind the passcode, the pipeline for every video and audio sink, and the restarts. No request goes to purpleUMe and GStreamer is not started.

More: [WHEP playback](https://purpleume.com/docs/whep/), [WHIP ingest](https://purpleume.com/docs/whip/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [pricing](https://purpleume.com/pricing/).
