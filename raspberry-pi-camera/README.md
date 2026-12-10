# Raspberry Pi camera into a room over WHIP

A Raspberry Pi with a camera module streams into a room of its own. A shell script on the Pi asks your server for a token with the Pi's device key, `rpicam-vid` reads the camera, and FFmpeg encodes H.264 Constrained Baseline and publishes it over [WHIP](https://purpleume.com/docs/whip/); systemd starts it at boot and again after every drop. Viewers open a page on any phone or laptop, type a passcode, see which Pis are streaming (from webhooks) and watch one.

**Each Pi is a participant for as long as it streams: at 720p that is $0.072 an hour, about $52 for a month around the clock.** Every viewer is a participant at the same rate while watching. On the Pro plan, the free allowance and the beta credit cover about 1,380 participant hours a month during the beta (one Pi around the clock and about 660 hours of watching), and the free allowance alone about 690 after it. If your project moderates video by default, the cameras are moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`device/pi-camera.sh`](device/pi-camera.sh) | Runs on the Pi: gets a token with the device key, then `rpicam-vid` into FFmpeg into WHIP. `TEST_PATTERN=1` sends a test picture instead |
| [`device/pi-camera.service`](device/pi-camera.service) | The systemd unit: starts the script at boot and again 10 s after it stops |
| [`device/pi-camera.env.example`](device/pi-camera.env.example) | The shape of `/etc/pi-camera.env` on the Pi: the server's address and the device key |
| [`app.go`](app.go) | The server: device tokens behind the device keys, viewer tokens behind the passcode, the webhook receiver and the list of cameras |
| [`main.go`](main.go) | Reads the settings from the environment and starts the server |
| [`index.html`](index.html) | The viewer page (`/`): the cameras with their state, and one camera at a time |
| [`app_test.go`](app_test.go) | Tests of `DEVICE_KEYS`, the device and viewer tokens, and the presence from signed webhooks |
| [`Dockerfile`](Dockerfile) | The server's container |

## Run it

You need Go 1.26 or later and a purpleUMe account. On the Pi you need Raspberry Pi OS (Bookworm or later) with `rpicam-apps`, `curl`, and FFmpeg 8.1 or later built with the `whip` muxer: check with `ffmpeg -hide_banner -muxers | grep whip`. Raspberry Pi OS's own FFmpeg is older; build 8.1 with `--enable-gpl --enable-libx264 --enable-openssl` (about 30 minutes on a Pi 5), or build it on another machine for `aarch64`. FFmpeg 8.0.x makes DTLS certificates that the media servers refuse about half the time.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/raspberry-pi-camera
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `VIEWER_PASSCODE` and one entry per Pi in `DEVICE_KEYS` (`porch:<key>`; make a key with `openssl rand -hex 24`).
4. Start the server: `go run .`
5. Without a Pi at hand, send a test picture from any Linux or macOS machine with FFmpeg 8.1:

   ```sh
   SERVER_URL=http://localhost:3000 DEVICE_KEY=<the porch key> TEST_PATTERN=1 bash device/pi-camera.sh
   ```

6. Open http://localhost:3000, type the passcode and click **Watch** next to `porch`: the picture appears after a second or two.

For the state of each camera in the list, add a webhook endpoint in the dashboard that points at `https://<your server>/webhooks/purpleume` (locally, through a tunnel such as cloudflared), and set its secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET`.

### On the Pi

Check the camera first with `rpicam-hello --list-cameras`. Then install the script and the unit, put the server's address and the Pi's key into `/etc/pi-camera.env`, and start it:

```sh
sudo cp device/pi-camera.sh /usr/local/bin/ && sudo chmod 755 /usr/local/bin/pi-camera.sh
sudo cp device/pi-camera.env.example /etc/pi-camera.env && sudo chmod 600 /etc/pi-camera.env
sudoedit /etc/pi-camera.env
sudo cp device/pi-camera.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now pi-camera
journalctl -u pi-camera -f
```

The unit runs as `pi`; change `User=` if your user has another name. It needs to be in the `video` group. Put the server where the Pi reaches it over HTTPS (any container host runs the [`Dockerfile`](Dockerfile)) and set `SERVER_URL` to its address.

## How it works

1. **Device keys.** `DEVICE_KEYS` lists every Pi with a key of its own. The script posts to `/api/device-token` with `Authorization: Bearer <key>`; the server compares the key with every entry in constant time and mints `{ room: cam-<name>, identity: pi-<name>, ttl: 10 minutes, grants: { publish: true, subscribe: false, sources: ['camera'], message: false } }`. The answer is the token as plain text, so the script needs no JSON parser. A Pi's token cannot publish sound, receive anything, send messages or reach another camera's room.
2. **The stream.** `rpicam-vid --codec yuv420` writes raw frames to a pipe, and FFmpeg encodes them with the settings of the WHIP docs: `libx264 -profile:v baseline -bf 0`, a keyframe every second (`-g` = the frame rate), 1.5 Mbit/s constant, `-f whip -pkt_size 1200 -ts_buffer_size 1048576 -authorization <token>`. The token is the stream key: it names the room and the identity. WHIP checks it only when the stream starts, so ten minutes of validity are enough.
3. **Restarts.** When the network drops, the camera fails or the stream is removed, FFmpeg exits and the script ends with it. systemd starts it again 10 s later (`Restart=always`), and the script fetches a fresh token first. 10 s keep the restarts under the WHIP limit of 10 sessions a minute for one identity.
4. **Presence.** `POST /webhooks/purpleume` checks the signature on the raw body (`purpleume.WebhookHandler`), handles each event id once and records `participant.joined` and `participant.left` of identities `pi-<name>` in their own room, with the reason of the leave (`timeout` when the Pi lost its network). An event older than the last one seen for that Pi is ignored.
5. **The page.** After the passcode, `/api/devices` lists the cameras with their state, refreshed every 15 s. **Watch** fetches a viewer token (`publish: false`, `message: false`) for that camera's room and connects with `Room.connect(token, { getToken })`; the Pi's video goes into the player, and `participantLeft` of the Pi shows that it went offline. The player comes back by itself when the Pi rejoins.

## Before you go live

- **Your sign-in.** Replace the passcode with your users and decide who may watch which camera. Keep the identity of each viewer tied to their account.
- **Device keys.** Treat each Pi as something that can be stolen: one key per Pi, kept in `/etc/pi-camera.env` with mode 600, and removed from `DEVICE_KEYS` when a Pi goes missing. A token already handed out stays valid for up to ten minutes; to cut a running stream at once, remove the participant with a ban through the REST API.
- **The state.** Presence lives in memory and is empty after a restart until the next join or leave. Keep it in your database, or ask the REST API for the rooms that run when the server starts.
- **Moderation and billing.** A camera that streams all day is billed all day, whether anyone watches or not. If your project moderates video by default, each camera is moderated all day too; decide per project whether these streams need it.
- **Heat and power.** Watch the Pi's temperature in an enclosure (`vcgencmd measure_temp`): throttling shows as dropped frames, not as an error. Use the official power supply; under-voltage resets the camera.
- **Network.** FFmpeg's whip muxer uses the first candidate of the server's answer and does not use TURN. The Pi's network must allow outbound UDP.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET, VIEWER_PASSCODE ... and DEVICE_KEYS` in the server's log | Put them in `.env` (or the host's variables) and restart |
| `curl: (22) The requested URL returned error: 401` on the Pi | `DEVICE_KEY` on the Pi differs from its entry in `DEVICE_KEYS` |
| `Unknown format 'whip'` | This FFmpeg has no whip muxer. Use 8.1 or later built with `--enable-openssl`, and set `FFMPEG` |
| `ssl/tls alert bad certificate` | FFmpeg 8.0.x. Use 8.1 or later |
| `ERROR: *** no cameras available ***` from `rpicam-vid` | The ribbon cable, or the camera is not enabled; check with `rpicam-hello --list-cameras` |
| `Could not write header` and the unit restarts every 10 s | FFmpeg tried a TCP or IPv6 candidate first, or outbound UDP is blocked. It usually works on the next start; if it never does, check the firewall |
| `Server returned 403 Forbidden` | The project's room or participant limit is reached, or the Pi's identity is banned |
| The picture stutters or freezes | The Pi is too slow for the size: lower `WIDTH`, `HEIGHT` or `FPS` in `/etc/pi-camera.env` |
| Every camera says "not seen yet" | The webhook endpoint is missing, points elsewhere, or `PURPLEUME_WEBHOOK_SECRET` is not its secret (deliveries get `400`) |

## Test

```sh
go test ./...
```

runs the tests with tokens signed locally and webhooks signed with a test secret: `DEVICE_KEYS`, the device token's room, identity, grants and lifetime, refused keys, the viewer token and the passcode, and the presence from signed, wrongly signed, repeated and late deliveries. No request goes to purpleUMe.

More: [WHIP ingest](https://purpleume.com/docs/whip/), [webhooks](https://purpleume.com/docs/webhooks/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
