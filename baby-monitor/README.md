# Baby monitor: a Raspberry Pi in the nursery, a parent's phone

A Raspberry Pi with a camera module and a USB microphone streams the nursery into a room over [WHIP](https://purpleume.com/docs/whip/): a shell script fetches a token with the Pi's device key, `rpicam-vid` reads the camera, and FFmpeg encodes H.264 and Opus and publishes both. Parents open a page on their phones, type a passcode, and watch and listen. The page measures the sound on the phone, rings with a vibration when it stays loud, keeps the screen on, and says when the camera goes offline.

**A monitor that runs 10 hours a night with one parent's phone connected the whole time is 2 participants for about 300 hours a month: at 720p that is about $43**, within the free allowance on the Pro plan; the beta credit covers a second parent's phone during the beta. If your project moderates video by default, the nursery camera is moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`device/nursery.sh`](device/nursery.sh) | Runs on the Pi: gets a token with the device key, then `rpicam-vid` and the microphone into FFmpeg into WHIP. `TEST_PATTERN=1` sends a test picture and a tone that comes and goes |
| [`device/nursery.service`](device/nursery.service) | The systemd unit: starts the script at boot and again 10 s after it stops |
| [`device/nursery.env.example`](device/nursery.env.example) | The shape of `/etc/nursery.env` on the Pi: the server's address, the device key and the microphone |
| [`app.go`](app.go) | The server: the Pi's token behind the device key, parents' tokens behind the passcode |
| [`main.go`](main.go) | Reads the settings from the environment and starts the server |
| [`index.html`](index.html) | The parents' page (`/`): video, sound, the sound meter and alarm, the screen kept on |
| [`sound.mjs`](sound.mjs) | The sound alarm: the level of the received audio, and when to ring |
| [`app_test.go`](app_test.go), [`test/sound.test.mjs`](test/sound.test.mjs) | Tests of the tokens and the passcode, and of the sound alarm |
| [`Dockerfile`](Dockerfile) | The server's container |

## Run it

You need Go 1.26 or later, Node.js 20 or later (for the alarm's tests only) and a purpleUMe account. On the Pi you need Raspberry Pi OS (Bookworm or later) with `rpicam-apps`, `curl`, a USB microphone, and FFmpeg 8.1 or later built with the `whip` muxer and libopus: check with `ffmpeg -hide_banner -muxers | grep whip`. Raspberry Pi OS's own FFmpeg is older; build 8.1 with `--enable-gpl --enable-libx264 --enable-libopus --enable-openssl`. FFmpeg 8.0.x makes DTLS certificates that the media servers refuse about half the time.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/baby-monitor
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `DEVICE_KEY` (`openssl rand -hex 24`), a `PARENT_PASSCODE` and the `NURSERY_ROOM`.
4. Start the server: `go run .`
5. Without a Pi at hand, send a test picture and a tone from any Linux or macOS machine with FFmpeg 8.1:

   ```sh
   SERVER_URL=http://localhost:3000 DEVICE_KEY=<the key> TEST_PATTERN=1 bash device/nursery.sh
   ```

6. Open http://localhost:3000 (on a phone: your computer's address, through HTTPS for the screen lock and the vibration), type the passcode and tap **Start watching and listening**. The tone sounds 4 seconds out of every 10; after a second and a half of it the alarm rings.

### On the Pi

Check the camera with `rpicam-hello --list-cameras` and the microphone with `arecord -L` (put its name in `MIC`, for example `plughw:CARD=Device,DEV=0`). Then install the script and the unit:

```sh
sudo cp device/nursery.sh /usr/local/bin/ && sudo chmod 755 /usr/local/bin/nursery.sh
sudo cp device/nursery.env.example /etc/nursery.env && sudo chmod 600 /etc/nursery.env
sudoedit /etc/nursery.env
sudo cp device/nursery.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now nursery
journalctl -u nursery -f
```

The unit runs as `pi` in the `video` and `audio` groups; change `User=` if your user has another name. For a dark room, use a NoIR camera module with infrared lights.

## How it works

1. **The Pi's token.** The script posts to `/api/device-token` with `Authorization: Bearer <DEVICE_KEY>`. The server compares the key in constant time and mints `{ room: NURSERY_ROOM, identity: 'nursery-camera', ttl: 10 minutes, grants: { publish: true, subscribe: false, sources: ['camera', 'microphone'], message: false } }`, as plain text for the script. WHIP checks the token only when a stream starts, and the script fetches a new one before every start.
2. **The stream.** `rpicam-vid --codec yuv420` writes raw frames to a pipe; FFmpeg reads them and the ALSA microphone, encodes `libx264 -profile:v baseline -bf 0` with a keyframe every second at 800 kbit/s and 15 fps, and Opus at 48 kHz, and sends both with `-f whip -pkt_size 1200 -ts_buffer_size 1048576 -authorization <token>`. In the room, the video is the `camera` track of `nursery-camera` and the sound its `microphone` track.
3. **Restarts.** When the network drops or the stream is removed, FFmpeg exits and systemd starts the script again 10 s later with a fresh token.
4. **Parents' tokens.** `/api/parent-token` takes `{ passcode, name }` and mints `{ identity: parent-<random>, ttl: 1 hour, grants: { publish: false, message: false } }`. Each phone gets its own identity, so two parents can watch at once. The page passes a `getToken` to `Room.connect`, so the SDK fetches a new token when it reconnects after the hour.
5. **The sound alarm.** The page plays the `microphone` track from a hidden audio element and feeds the same track into an `AnalyserNode` ([`sound.mjs`](sound.mjs)). Every 200 ms it computes the level in dBFS. `SoundAlarm` rings when the level stays at or above the slider's threshold for 1.5 s, then keeps quiet for 30 s, so a door or a cough does not ring and crying rings once. Ringing shows the time and vibrates the phone where the browser allows it.
6. **The phone.** The tap that starts the page also asks for a screen wake lock, and asks again when the page becomes visible. `playbackBlocked` asks for a tap and then calls `room.resumePlayback()`. When `nursery-camera` leaves, the page says the camera is offline and vibrates; the picture comes back by itself when the Pi rejoins.

## Before you go live

- **Your sign-in.** Replace the passcode with your users, one room per family, and the parents of that family as the only ones who get its tokens.
- **The screen must stay on.** Browsers measure and play sound only while the page is open and visible. A phone that locks its screen stops the alarm; the wake lock prevents that while the page is in front, and plugging the phone in keeps it from running out overnight.
- **The device key.** It lives on the Pi in `/etc/nursery.env` with mode 600. If the Pi is lost, change `DEVICE_KEY` on the server; a token already handed out stays valid for up to ten minutes.
- **Moderation and billing.** If your project moderates video by default, the nursery camera is moderated and billed for every minute it streams. A private family camera is a reason to turn moderation off for its project.
- **Heat and noise.** Put the Pi where it cannot be reached from the cot, keep its cables out of reach, and use a case with air: throttling shows as dropped frames. A fan adds noise that raises the sound meter; set the alarm above it.
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The Pi's network must allow outbound UDP.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` (or `DEVICE_KEY`, `PARENT_PASSCODE`) in the server's log | Put it in `.env` (or the host's variables) and restart |
| `curl: (22) The requested URL returned error: 401` on the Pi | `DEVICE_KEY` on the Pi differs from the server's |
| `Unknown format 'whip'` | This FFmpeg has no whip muxer. Use 8.1 or later built with `--enable-openssl`, and set `FFMPEG` |
| `Unknown encoder 'libopus'` | Build FFmpeg with `--enable-libopus` |
| `cannot open audio device default` | Set `MIC` to the name `arecord -L` shows for the USB microphone |
| `Could not write header` and the unit restarts every 10 s | FFmpeg tried a TCP or IPv6 candidate first, or outbound UDP is blocked. It usually works on the next start; if it never does, check the firewall |
| The picture shows, but no sound on the phone | Tap the page once: the browser held the sound back |
| The alarm rings all the time, or never | Move the slider: the meter turns orange above the threshold |
| The screen of the phone still locks | The browser has no screen wake lock, or the page is not on HTTPS |

## Test

```sh
go test ./...
npm test
```

`go test` runs the tests of the server with tokens signed locally: the Pi's token (room, identity, camera and microphone only, ten minutes), refused device keys, the parents' tokens and the passcode, and missing settings. `npm test` runs the tests of the sound alarm: the level of a block of samples, the hold time, a short noise, the cool-down. No request goes to purpleUMe.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
