# Capture a desktop with FFmpeg and send it over WHIP

Browser screen sharing needs a person to click **Share**. A control-room PC, a build machine or a kiosk has nobody to click, so FFmpeg captures the desktop itself, encodes it for text (few frames, sharp pictures) and publishes it into a wall room over [WHIP](https://purpleume.com/docs/whip/). Each machine has its own key and its own identity, `screen-<machine>`. Operators open a wall page that shows every machine's screen side by side, enlarge one with a click, and see at once when a capture stops.

**On the Pro plan, the free allowance and the beta credit cover about 138 hours a month of 4 screens on a wall watched by 6 operators during the beta** (10 participants, 720p, video not moderated), and the free allowance alone about 69 hours after it. Every captured machine is a participant for as long as it sends. A 1080p wall needs the Business plan and costs more per minute. If your project moderates video by default, the screens are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`capture.mjs`](capture.mjs) | Runs on each captured machine: gets the machine's token from the wall server, captures the desktop with FFmpeg (gdigrab or ddagrab, avfoundation, x11grab), publishes it over WHIP, and starts again when it stops |
| [`app.mjs`](app.mjs) | The wall server: machine tokens behind each machine's key in `MACHINE_KEYS`, watch-only tokens for operators behind `OPERATOR_PASSCODE` |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the wall server |
| [`public/index.html`](public/index.html) | The wall (`/`): a tile per machine, a click to enlarge, and a grey tile when a capture stops |
| [`test/wall.test.mjs`](test/wall.test.mjs) | Tests of the machine and operator tokens, the keys, the room class, the capture inputs, FFmpeg's arguments and the restart, with FFmpeg replaced |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The wall server's container and the Railway and Render settings. FFmpeg is not in it: it runs on the captured machines |

## Run it

You need Node.js 20.6 or later and a purpleUMe account. On each captured machine you also need FFmpeg 8.1 or later built with the `whip` muxer: check with `ffmpeg -hide_banner -muxers | grep whip`. Many distribution packages leave the muxer out, because it needs FFmpeg built with OpenSSL (`--enable-openssl`). FFmpeg 8.0.x makes DTLS certificates that the media servers refuse about half the time.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ffmpeg-screen-whip
   npm install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and an `OPERATOR_PASSCODE` of 12 characters or more. Make a key for your computer (`node -e "console.log(crypto.randomBytes(24).toString('base64url'))"`), and set `MACHINE_KEYS=build-01=<key>`, `MACHINE=build-01` and `MACHINE_KEY=<key>`.
4. Start the wall server, and the capture in a second terminal:

   ```sh
   npm run dev
   npm run capture
   ```

   `CAPTURE` left empty picks gdigrab on Windows, avfoundation on macOS and x11grab on Linux. `CAPTURE=test` sends a test picture instead.

5. Open http://localhost:3000 and type the operator passcode: your desktop appears in its tile after a few seconds. Click it to enlarge it. Stop the capture with Ctrl+C: the tile turns grey.

### On the captured machines

Copy `capture.mjs` and `package.json` to each machine (it needs no packages), set `SERVER_URL`, `MACHINE`, `MACHINE_KEY`, and `CAPTURE` and `SCREEN` if the default does not fit:

| System | `CAPTURE` | `SCREEN` | Run it as |
| --- | --- | --- | --- |
| Windows | `gdigrab` (any GPU), or `ddagrab` (Desktop Duplication on the GPU, less CPU) | for ddagrab, the monitor index (`0`) | a scheduled task "At log on" of the user whose desktop is shown |
| macOS | `avfoundation` | `Capture screen 0` (`ffmpeg -f avfoundation -list_devices true -i ""` lists them) | a LaunchAgent in that user's session; allow FFmpeg (or Terminal) under **Privacy & Security > Screen Recording** |
| Linux (X11) | `x11grab` | the display, `:0.0` | a systemd user service with `Environment=DISPLAY=:0` |

### On Railway

Create a service from this repository with the root directory `ffmpeg-screen-whip`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `MACHINE_KEYS`, `OPERATOR_PASSCODE`, `WALL_ROOM`, `MAX_RESOLUTION` and `TRUST_PROXY=1` in the service's variables, and give it a public domain. Use that domain as `SERVER_URL` on the machines.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `ffmpeg-screen-whip/render.yaml`. Render asks for the secret, the machine keys and the passcode, builds the Dockerfile and checks `GET /healthz`.

## How it works

1. **The machine token.** A machine posts `{ machine }` to `/api/machine-token` with `Authorization: Bearer <MACHINE_KEY>`. The server looks up that machine's key in `MACHINE_KEYS`, compares it in constant time, and mints `{ room: WALL_ROOM, identity: 'screen-<machine>', name: <machine>, ttl: 12 hours, maxResolution, grants: { publish: true, subscribe: false, sources: ['camera'], message: false } }`. WHIP publishes video as the `camera` source, so that is the one source granted. A key only ever gets the token of its own machine. The answer also carries the picture height and bitrate of the room class.
2. **The room class.** `MAX_RESOLUTION` is `720p` (1280x720 at 1500 kbit/s) or `1080p` (1920x1080 at 3000 kbit/s, Business plan and up). The first participant who opens a room fixes its class, so every token of the wall, machines and operators, carries the same `maxResolution`.
3. **FFmpeg.** The capture input, then `-an`, `scale=<w>:<h>:force_original_aspect_ratio=decrease` (the screen fitted into the class without stretching), `-r 10`, `libx264 -profile:v baseline -bf 0 -g 20` (a keyframe every 2 s), a constant bitrate, and `-f whip -pkt_size 1200 -ts_buffer_size 1048576`. The larger UDP send buffer keeps a keyframe from filling the default one, which stops FFmpeg with `UDP send blocked` a few seconds after it connects. Screens are mostly still with small details: at 10 fps each picture gets three times the bits it would get at 30 fps, and text stays readable.
4. **Restarts.** FFmpeg connects to the first ICE candidate of the server's answer only. When that candidate is TCP, or IPv6 on a network without it, the session does not come up (`Could not write header`) and `capture.mjs` tries again after a second. A display change or a lost network ends FFmpeg; it waits 2 s, then longer each time up to 30 s, and starts again with a fresh token. Ctrl+C or `SIGTERM` sends FFmpeg `SIGINT`, and FFmpeg ends its session with `DELETE`.
5. **The wall.** `/api/operator-token` checks the passcode and mints `{ publish: false, subscribe: true }` with the same `maxResolution`, and lists the machine identities, so the wall shows a tile for every machine before it sends. A subscribed video fills its tile; `participantLeft` turns the tile grey with "capture stopped"; a click enlarges a tile to the whole window.

## Before you go live

- **What is on the screen.** Everything on the captured desktop goes to the wall: notifications, passwords typed in clear, private windows. Capture dedicated machines or a dedicated monitor (`ddagrab` with `SCREEN`), and tell the people who use them.
- **Keys.** Give every machine its own key, keep it in the machine's service settings and not in shared images, and remove a machine from `MACHINE_KEYS` to cut it off at its next start. To cut off a stream that runs, remove the participant with the REST API.
- **Your sign-in.** Replace the operator passcode with your sign-in, and with several walls, give each its own room.
- **Text size.** At 720p, dense text such as logs and code gets hard to read when a 4K screen is scaled down. Use 1080p (Business plan), capture a single monitor, or set the machine's display to 1920x1080.
- **CPU.** gdigrab, avfoundation and x11grab copy the screen on the CPU; at 10 fps that is light, but the encode costs a share of a core. On Windows, ddagrab uses the GPU.
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The machines must be allowed to send UDP to the internet.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, MACHINE_KEYS ...` | Put them in `.env` (or the service's variables): machine keys of 16 characters or more, the passcode of 12 or more, and `MAX_RESOLUTION` `720p` or `1080p` |
| `machine token: HTTP 401` | `MACHINE` is not in the server's `MACHINE_KEYS`, or `MACHINE_KEY` differs from the key there |
| `Unknown format 'whip'` | This FFmpeg has no whip muxer. Use FFmpeg 8.1 or later built with `--enable-openssl`, and set `FFMPEG_PATH` |
| `ssl/tls alert bad certificate` | FFmpeg 8.0.x. Use 8.1 or later |
| `UDP send blocked, please increase the buffer via -ts_buffer_size` | Keep `-ts_buffer_size 1048576`; on Linux, raise `net.core.wmem_max` if it still appears |
| macOS: a black picture | FFmpeg has no Screen Recording permission, or the capture runs outside the user's session |
| Linux: `Cannot open display` or a black picture under Wayland | x11grab needs an X11 session and `DISPLAY`. Log in to an X11 session, or capture through PipeWire with another tool |
| Linux: `failed to load library 'libxcb.so.1'` and FFmpeg aborts | Static FFmpeg builds load the X11 client library at run time: install `libxcb` (`dnf install libxcb` or `apt install libxcb1`) |
| Windows: `ddagrab` fails | Use `gdigrab`; ddagrab needs Windows 8 or later and a session with a desktop (not a service running before log-on) |
| `WHIP session did not come up, trying again` over and over | The machine cannot send UDP to the internet |
| A tile stays grey | That machine's capture does not run or keeps failing: read its log |

## Test

```sh
npm test
```

runs the tests with FFmpeg replaced: the machine tokens with their identities, grants and keys, the operator tokens, the same `maxResolution` for both, the 720p and 1080p settings, the capture input for each system, FFmpeg's arguments, and the restart after a WHIP session that did not come up. No request goes to purpleUMe and FFmpeg is not started.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [pricing](https://purpleume.com/pricing/).
