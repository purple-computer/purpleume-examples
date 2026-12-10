# NVIDIA Jetson camera with hardware encoding, and detections on top

A program on an NVIDIA Jetson joins a room as a participant with the [Go SDK](https://purpleume.com/docs/join-from-server/). A GStreamer pipeline reads a CSI or USB camera and encodes H.264 Constrained Baseline with the Jetson's hardware encoder (`nvv4l2h264enc`); the program writes the pictures to its camera track. Your vision program on the same Jetson sends what it sees as small JSON datagrams, and the program forwards them to the room as [messages](https://purpleume.com/docs/messages/). Viewers open a page behind a passcode that plays the camera and draws the boxes over it.

**The Jetson is a participant for as long as it runs: at 720p that is $0.072 an hour, about $52 for a month around the clock.** Every viewer is a participant at the same rate while watching. On the Pro plan, the free allowance and the beta credit cover about 1,380 participant hours a month during the beta (the camera around the clock and about 660 hours of watching), and the free allowance alone about 690 after it. If your project moderates video by default, the camera is moderated and billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`camera/main.go`](camera/main.go) | Runs on the Jetson: gets a token with the device key, joins the room, publishes the camera from GStreamer, forwards detections, and starts the pipeline again when it stops |
| [`camera/pipeline.go`](camera/pipeline.go) | The GStreamer pipeline for each camera (`csi`, `usb`, `test`) and encoder (`nvv4l2h264enc`, `x264enc`) |
| [`camera/h264.go`](camera/h264.go) | Cuts GStreamer's H.264 byte stream into pictures for the SDK |
| [`camera/detections.go`](camera/detections.go) | Reads and checks the vision program's datagrams, and sends the newest at most 5 times a second |
| [`deploy/jetson-camera.service`](deploy/jetson-camera.service), [`deploy/jetson-camera.env.example`](deploy/jetson-camera.env.example) | The systemd unit and the shape of `/etc/jetson-camera.env` on the Jetson |
| [`app.go`](app.go), [`main.go`](main.go) | The server: the Jetson's token behind the device key, viewer tokens behind the passcode, the page |
| [`index.html`](index.html) | The viewer page (`/`): the camera, the boxes and a list of what is in the picture |
| [`app_test.go`](app_test.go), [`camera/camera_test.go`](camera/camera_test.go) | Tests of the tokens, the pipeline, the H.264 cutting, the detections and their rate |
| [`Dockerfile`](Dockerfile) | The server's container |

## Run it

You need Go 1.26 or later and a purpleUMe account. On the Jetson you need JetPack 5 or 6 (with GStreamer and the `nvarguscamerasrc`, `nvvidconv` and `nvv4l2h264enc` elements it brings). The program itself is one static binary: build it on your computer.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/jetson-camera
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `DEVICE_KEY` (`openssl rand -hex 24`), a `VIEWER_PASSCODE` and the `CAMERA_ROOM`.
4. Start the server: `go run .`
5. Without a Jetson at hand, run the camera program with a test picture on any Linux machine with GStreamer (`gstreamer1.0-plugins-base`, `-good`, `-bad` and `-ugly` for `x264enc`):

   ```sh
   SERVER_URL=http://localhost:3000 DEVICE_KEY=<the key> SOURCE=test ENCODER=x264enc go run ./camera
   ```

6. Open http://localhost:3000, type the passcode and click **Watch**: a ball bounces after a second or two. Send a detection as your vision program would, and a box appears for a moment:

   ```sh
   echo '{"objects":[{"label":"person","score":0.9,"box":[0.4,0.2,0.3,0.6]}]}' > /dev/udp/127.0.0.1/5005
   ```

### On the Jetson

```sh
GOOS=linux GOARCH=arm64 go build -o jetson-camera ./camera   # on your computer
scp jetson-camera deploy/* jetson@<the jetson>:
```

Then, on the Jetson, check the camera (`gst-launch-1.0 nvarguscamerasrc num-buffers=30 ! fakesink` for CSI, `v4l2-ctl --list-devices` for USB), put the server's address, the key, `SOURCE` and `ENCODER` into `/etc/jetson-camera.env`, and start the unit:

```sh
sudo cp jetson-camera /usr/local/bin/
sudo cp jetson-camera.env.example /etc/jetson-camera.env && sudo chmod 600 /etc/jetson-camera.env
sudoedit /etc/jetson-camera.env
sudo cp jetson-camera.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now jetson-camera
journalctl -u jetson-camera -f
```

The Jetson Orin Nano has no video encoder: set `ENCODER=x264enc` there. The Jetson Nano, Xavier NX, Orin NX and AGX Orin encode in hardware.

### Your vision program

Send one UDP datagram per analysed frame to `127.0.0.1:5005`, JSON with box coordinates as fractions of the picture (x, y, width, height, from 0 to 1):

```json
{"objects":[{"label":"person","score":0.91,"box":[0.12,0.30,0.20,0.55]}]}
```

An empty list clears the boxes. The vision program reads the camera on its own (a second pipeline, or DeepStream with a `tee`); it only needs to send the results here.

## How it works

1. **The token.** The program posts to `/api/device-token` with `Authorization: Bearer <DEVICE_KEY>`. The server compares the key in constant time and mints `{ room: CAMERA_ROOM, identity: 'jetson-camera', ttl: 1 hour, grants: { publish: true, subscribe: false, sources: ['camera'], message: true } }`. The program passes the same request as `GetToken` to `rtc.Connect`, so the SDK fetches a new token when it reconnects after the hour.
2. **Joining.** `rtc.Connect` with `Subscribe: rtc.SubscribeNone` (the camera receives nothing) and `Messages: true`. `rtc.NewLocalTrack({ Codec: rtc.CodecH264 })` and `room.Publish` make the camera track.
3. **The pipeline.** For a CSI camera with the hardware encoder: `nvarguscamerasrc ! video/x-raw(memory:NVMM),width=1280,height=720,framerate=30/1,format=NV12 ! nvv4l2h264enc profile=0 control-rate=1 bitrate=2000000 iframeinterval=30 idrinterval=30 insert-sps-pps=true ! h264parse config-interval=-1 ! video/x-h264,stream-format=byte-stream,alignment=au ! fdsink fd=1`. Baseline profile, constant bitrate, an IDR frame with SPS and PPS every second: a new viewer sees the picture within a second, because the encoder cannot be asked for a keyframe from outside.
4. **Pictures.** [`camera/h264.go`](camera/h264.go) reads the byte stream NAL unit by NAL unit and starts a new picture at an SPS, PPS or SEI, or at a slice whose first macroblock is 0. Each picture goes to `track.WriteSample(frame, 1s/FPS)`. When the pipeline stops (the camera unplugged, `nvargus-daemon` restarted), the program starts it again after 2 s; the room stays.
5. **Detections.** A UDP listener checks every datagram (a label of 1 to 40 characters, a score and box values from 0 to 1, at most 50 objects, under 4096 bytes) and keeps only the newest. Every 200 ms, if there is a newer one, it goes out with `room.SendMessage(payload, { Topic: "detections" })`, once the connection for messages is open.
6. **The page.** `Room.connect(token, { getToken, messages: true })` with a viewer token (`publish: false`, `message: false`; receiving messages needs no grant). The `message` handler accepts topic `detections` only from `from.identity === 'jetson-camera'`, draws the boxes on a canvas over the part of the player the picture fills, and drops them after 1.5 s without news. Labels go into the page as text.

## Before you go live

- **Your sign-in.** Replace the passcode with your users and decide who may watch.
- **The device key.** It lives in `/etc/jetson-camera.env` with mode 600. If the Jetson is lost, change `DEVICE_KEY` on the server; a token already handed out stays valid for up to an hour, and the SDK reconnects with it until then. To cut it off at once, remove the participant with a ban through the REST API.
- **Moderation and billing.** A camera that runs all day is billed all day. If your project moderates video by default, it is moderated all day too.
- **Power and heat.** Run the Jetson in a power mode that leaves room for the encoder and your model (`nvpmodel`), and watch for throttling (`tegrastats`).
- **Messages are not stored.** Viewers who join later see only new detections. Keep results you need afterwards in your own store.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` (or `DEVICE_KEY`, `VIEWER_PASSCODE`) in the server's log | Put it in `.env` (or the host's variables) and restart |
| `device token: HTTP 401` from the program | `DEVICE_KEY` on the Jetson differs from the server's |
| `no element "nvv4l2h264enc"` | No hardware encoder (Orin Nano), or not JetPack: set `ENCODER=x264enc` |
| `no element "x264enc"` | Install `gstreamer1.0-plugins-ugly` |
| `camera: gst-launch-1.0: exit status 1` again and again with `nvarguscamerasrc` | Check the CSI camera with `gst-launch-1.0 nvarguscamerasrc num-buffers=30 ! fakesink`; restart `nvargus-daemon` |
| `data is not a H264 bitstream` | Something else writes to stdout: keep `-q` and `fdsink fd=1` in the pipeline |
| `limit: ... video_bitrate` or `video_resolution` | The picture is larger or faster than the room allows (720p, 2 Mbit/s): lower `WIDTH`, `HEIGHT` or `BITRATE` |
| `detections: dropped a datagram` | Your vision program sends another format; see "Your vision program" |
| The picture shows, no boxes | Nothing reaches `DETECTIONS_ADDR`, or the boxes are older than 1.5 s |

## Test

```sh
go test ./...
```

runs the tests with tokens signed locally and no camera: the Jetson's token (room, identity, camera and messages only), refused device keys, the viewer token, the pipelines for each camera and encoder, cutting an H.264 stream into pictures, checking the detections, and sending only the newest. No request goes to purpleUMe and GStreamer is not started.

More: [join from your server](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [web SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
