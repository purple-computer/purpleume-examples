# Wildlife camera that streams only while somebody watches

A Raspberry Pi or Jetson at a bird feeder or a pond stays offline until a visitor opens the page. The visitor's token request wakes it: the camera program asks your server every few seconds whether to come online, then joins the room with the [Go SDK](https://purpleume.com/docs/join-from-server/), starts the camera and publishes it. When the last visitor has left the room, it stops the camera and leaves. While nobody watches, nothing is sent and the camera is not a participant, which matters on a solar battery and a mobile data plan.

**The camera is a participant only while it is online.** With 40 visits a day of about 6 minutes each, it is online about 130 hours a month and the visitors watch about 120: at 720p that is about $18 a month, against $52 for the camera alone around the clock. On the Pro plan the free allowance covers about 690 participant hours a month, and the beta credit as much again during the beta. If your project moderates video by default, the camera is moderated and billed on top while it is online. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`camera/main.go`](camera/main.go) | Runs on the camera: asks whether to come online, joins, runs the camera command and publishes its pictures, and leaves when nobody watches |
| [`camera/idle.go`](camera/idle.go) | When to leave: after `IDLE_SECONDS` without a visitor, counted from joining |
| [`camera/h264.go`](camera/h264.go) | Cuts the camera command's H.264 byte stream into pictures for the SDK |
| [`deploy/wildlife-camera.service`](deploy/wildlife-camera.service), [`deploy/wildlife-camera.env.example`](deploy/wildlife-camera.env.example) | The systemd unit and the shape of `/etc/wildlife-camera.env` on the camera, with commands for the Pi and the Jetson |
| [`app.go`](app.go), [`main.go`](main.go) | The server: visitor tokens that also wake the camera, the camera's state and token behind the device key, the page |
| [`index.html`](index.html) | The visitors' page (`/`) |
| [`app_test.go`](app_test.go), [`camera/camera_test.go`](camera/camera_test.go) | Tests of waking, the tokens and the device key, the idle clock, the server calls and the H.264 cutting |
| [`Dockerfile`](Dockerfile) | The server's container |

## Run it

You need Go 1.26 or later and a purpleUMe account. On the camera you need Raspberry Pi OS with `rpicam-apps` and a camera module, or a Jetson with JetPack's GStreamer. The camera program is one static binary: build it on your computer.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/wildlife-camera
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `DEVICE_KEY` (`openssl rand -hex 24`), a `VIEWER_PASSCODE` and the `CAMERA_ROOM`.
4. Start the server: `go run .`
5. Without a camera at hand, run the camera program with FFmpeg's test picture on any machine with FFmpeg:

   ```sh
   SERVER_URL=http://localhost:3000 DEVICE_KEY=<the key> \
   CAMERA_CMD="ffmpeg -hide_banner -loglevel error -re -f lavfi -i testsrc2=size=1280x720:rate=30 -pix_fmt yuv420p -c:v libx264 -profile:v baseline -preset ultrafast -tune zerolatency -bf 0 -g 30 -b:v 1500k -f h264 -" \
   go run ./camera
   ```

   It says `waiting for visitors` and sends nothing.
6. Open http://localhost:3000, type the passcode and click **Watch**. The program goes online within `POLL_SECONDS` (5), and the picture follows a few seconds later. Click **Stop watching**: 30 seconds later the program goes offline again.

### On the camera

```sh
GOOS=linux GOARCH=arm64 go build -o wildlife-camera ./camera   # on your computer
scp wildlife-camera deploy/* pi@<the camera>:
```

On the camera, check it first (`rpicam-hello --list-cameras` on a Pi), put the server's address and the key into `/etc/wildlife-camera.env` (on a Jetson also the `CAMERA_CMD` given there), and start the unit:

```sh
sudo cp wildlife-camera /usr/local/bin/
sudo cp wildlife-camera.env.example /etc/wildlife-camera.env && sudo chmod 600 /etc/wildlife-camera.env
sudoedit /etc/wildlife-camera.env
sudo cp wildlife-camera.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now wildlife-camera
journalctl -u wildlife-camera -f
```

## How it works

1. **Waking.** `/api/watch` takes the passcode, mints a visitor token (`publish: false`, `message: false`) and notes that the camera is wanted for the next 90 seconds. The camera calls `GET /api/device/state` with `Authorization: Bearer <DEVICE_KEY>` every `POLL_SECONDS` and gets `{ "stream": true }` in that time. That answer uses the request up, so a camera that has left again stays offline until the next visitor asks for a token.
2. **Joining.** The camera posts to `/api/device-token` and gets `{ room: CAMERA_ROOM, identity: 'wildlife-camera', ttl: 1 hour, grants: { publish: true, subscribe: false, sources: ['camera'], message: false } }`. It joins with `rtc.Connect` (`Subscribe: rtc.SubscribeNone`, and the same request as `GetToken` for visits longer than the hour), and publishes an H.264 track made with `rtc.NewLocalTrack`.
3. **The picture.** The program starts `CAMERA_CMD` (by default `rpicam-vid --codec h264 --profile baseline --intra 30 --inline ... --output -`), cuts its output into pictures and writes each with `track.WriteSample(frame, 1s/FPS)`. A keyframe every second lets a visitor see the picture within a second of the camera's arrival; the command is started again if it stops.
4. **Leaving.** Every 2 seconds the program counts the others in the room (`room.Participants()`): all of them are visitors. After `IDLE_SECONDS` with nobody, counted from joining, it closes the room, which stops the camera command, and goes back to asking. A visitor who gave up before the camera arrived does not keep it online.
5. **The page.** The visitor connects at once with `Room.connect(token, { getToken })` and sees "Waking the camera" until the camera's video arrives with `trackSubscribed`. **Stop watching**, or closing the page, disconnects, so the camera can leave sooner.

## Before you go live

- **Who may wake it.** A public page with no passcode lets anyone wake the camera, and every visitor is a participant. Keep a sign-in, or limit how many visitor tokens an address gets per hour, and remember the Free plan's 10 participants per room.
- **Power.** A Pi with its camera draws about 3 W streaming and much less waiting; size the solar panel and battery for the idle draw plus your expected hours online.
- **Data.** At 1.5 Mbit/s an hour online is about 680 MB. Lower `--bitrate` and the size in `CAMERA_CMD` for a slow or capped uplink.
- **Weather and heat.** Use a weatherproof case with a vent; a Pi in the sun throttles, which shows as dropped frames.
- **The device key.** It lives in `/etc/wildlife-camera.env` with mode 600. If the camera is stolen, change `DEVICE_KEY` on the server.
- **Network.** The SDK uses TURN when UDP is blocked, but each poll and the start of a visit need the server to be reachable over HTTPS.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` (or `DEVICE_KEY`, `VIEWER_PASSCODE`) in the server's log | Put it in `.env` (or the host's variables) and restart |
| `state: /api/device/state: HTTP 401` on the camera | `DEVICE_KEY` on the camera differs from the server's |
| The page says "Waking the camera" for longer than a minute | The camera is not running or cannot reach the server: read `journalctl -u wildlife-camera` |
| `camera: exec: "rpicam-vid": executable file not found` | Install `rpicam-apps`, or set `CAMERA_CMD` |
| `camera: data is not a H264 bitstream` | `CAMERA_CMD` writes something else to stdout: it must be raw H.264, with logs on stderr |
| `camera: the camera command ended` again and again | Run `CAMERA_CMD` by hand and read its errors (a busy or missing camera) |
| The camera never goes offline | Somebody still has the page open; each open page is a visitor |

## Test

```sh
go test ./...
```

runs the tests with tokens signed locally and no camera: a visitor waking the camera once, the 90 seconds running out, a wrong passcode waking nothing, the camera's token (camera only) and refused device keys, the idle clock, the camera's calls to the server, the default camera command and cutting an H.264 stream into pictures. No request goes to purpleUMe.

More: [join from your server](https://purpleume.com/docs/join-from-server/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
