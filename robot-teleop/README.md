# Robot teleoperation with a Go participant

An operator opens a web page, sees what the robot's camera sees, and drives it with the keyboard, a gamepad or the on-screen buttons. The robot runs a Go program built on the `rtc` package of the Go SDK: it joins the robot's room, publishes the camera, and follows the drive commands that the page sends as room messages. Twice a second it answers with its state on another topic, drawn over the video. When commands stop coming, when the operator leaves, or while the connection is reconnecting, the robot stops by itself. The recipe is `run()` in [`robot/main.go`](robot/main.go) and the `Driver` in [`robot/drive.go`](robot/drive.go).

Here the camera is ffmpeg's test pattern and the motors are a `LogMotor` that writes what it would do, so you can run the whole thing on one computer before it goes on a robot.

**A robot and one operator are two participants at 720p: $0.144 an hour while both are in the room.** On the Pro plan, the free allowance and the beta credit cover about 690 such hours a month during the beta, and the free allowance alone about 345 hours after it. The robot counts while it is in the room, also when nobody watches. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`robot/main.go`](robot/main.go) | The robot: fetches its token, `rtc.Connect` with `Messages: true` and `OnMessage` for the `cmd` topic, publishes a VP8 camera track, runs the watchdog and sends telemetry |
| [`robot/drive.go`](robot/drive.go) | `ParseCommand`, the `Motor` interface, `LogMotor`, and the `Driver`: follows one controller, stops on silence, on reconnection and when the controller leaves |
| [`robot/camera.go`](robot/camera.go) | The ffmpeg arguments (a test pattern or a V4L2 camera, VP8 with a keyframe every second) and a reader of the IVF stream ffmpeg writes |
| [`server.go`](server.go), [`main.go`](main.go) | The server: `POST /api/robot-token` for the robot, `POST /api/token` for operators (one driver per robot, checked with the REST API), the page, `GET /healthz` |
| [`index.html`](index.html) | The operator page, embedded in the binary: joins with `@purpleume/rtc`, shows the robot's camera and telemetry, reads keys, buttons and the gamepad, and sends commands to the robot only |
| [`server_test.go`](server_test.go), [`robot/robot_test.go`](robot/robot_test.go) | Tests of the tokens and the driver lock, and of the commands, the watchdog, the IVF reader, the ffmpeg arguments and the token request |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The server's container and the settings for Railway and Render |

## Run it

You need Go 1.26 or later, ffmpeg with libvpx (most builds have it) and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/robot-teleop
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose an `OPERATOR_PASSCODE` and a different `ROBOT_PASSCODE`, each of 12 or more characters. Start the server:

   ```sh
   go run .
   ```

4. In a second terminal, in the same folder, start the robot. It reads `ROBOT_PASSCODE` from `.env`:

   ```sh
   go run ./robot -robot robot-07
   ```

   It logs `in room robot-07, sending the camera`.
5. Open http://localhost:8080, type your name and the operator passcode, keep the robot `robot-07`, and press **Drive**. The test pattern appears. Hold **W** or the up arrow: the robot logs `motor: linear +0.50 angular +0.00` ten times a second, and the overlay says `moving`. Let go, and it logs `motor: stop (operator released the controls)`.
6. Open the page in a second browser and press **Drive**: it answers `Ada is driving robot-07`. Press **Watch** instead: it shows the video and the telemetry, without the controls.

### On a robot

Build the robot program for the robot's processor, copy it over, and give it the camera:

```sh
GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build -o robot-teleop-robot ./robot
ROBOT_PASSCODE=... ./robot-teleop-robot -server https://<your server> -robot robot-07 -camera /dev/video0 -size 640x480 -fps 30
```

`-camera` takes a V4L2 device, such as a USB (UVC) camera. `v4l2-ctl --list-formats-ext -d /dev/video0` lists the sizes it offers. To start the program with the robot, run it as a systemd service with `Restart=always` and the passcode in an `EnvironmentFile`. Then replace `LogMotor` with your motor controller: anything that implements `Drive(linear, angular float64)` and `Stop(reason string)`, for example a serial link to the motor board or a publisher of `cmd_vel` in ROS 2.

### Deploy the server

- **Railway.** Create a service from this repository with the root directory `robot-teleop`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `OPERATOR_PASSCODE` and `ROBOT_PASSCODE`, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `robot-teleop/render.yaml`. It asks for the same values.

Run one instance: the server remembers in memory who is driving which robot.

## How it works

1. **Tokens.** The robot posts `{"robot":"robot-07"}` to `POST /api/robot-token` with `ROBOT_PASSCODE` as a Bearer token. The robot's identity is also its room. Its token may publish the camera, receives no media and may send messages. An operator posts the passcode, the robot, a name and a role to `POST /api/token`: both roles receive and publish nothing; only the driver's token has `message: true`, so a watcher's page cannot send commands even if someone edits it. All tokens say `MaxResolution: 720p` and are signed locally with `purpleume.NewTokenMinter`.
2. **One driver.** The server remembers who drives each robot. When someone else asks to drive, it asks the REST API (`client.Participants.ListAll`) whether that driver is still in the room: if so, it answers 409 with the driver's name; if they have left, control passes on. The driver's page sends its identity back when the SDK reconnects, so a reconnection keeps control.
3. **The camera.** ffmpeg captures the camera, or draws `testsrc2`, and encodes VP8 with a keyframe every second, writing an IVF stream to its stdout. The robot reads it frame by frame and writes each frame to an `rtc.NewLocalTrack` (`CodecVP8`, `SourceCamera`) published with `room.Publish`. The robot connects with `Subscribe: rtc.SubscribeNone`: it receives no media.
4. **Commands.** The page reads the keys, the buttons and the first gamepad, and sends `{"linear":0.5,"angular":0}` with `room.sendMessage(..., { topic: 'cmd', to: robot })` ten times a second while the controls are held, then three stops. These are velocities to drive at now, not increments, so a late or lost message does not add up. Ten a second is under the limit of 20 messages a second for each participant.
5. **What the robot accepts.** `OnMessage` takes only the `cmd` topic, and only messages with `From` set, which the server fills in. `ParseCommand` refuses anything that is not two numbers and clamps them to -1 and 1. The `Driver` follows the first sender and ignores others until that one leaves.
6. **Stopping.** A watchdog ticks every 50 ms and stops the motors when the last command is older than `-timeout` (500 ms). On `rtc.Reconnecting` the robot stops and ignores commands until `rtc.Reconnected`; when the controller leaves (`rtc.ParticipantLeft`) it stops too. The page clears the keys when its window loses focus.
7. **Telemetry.** Twice a second the robot sends its velocity, whether it is stopped and why, and whose commands it follows on the `telemetry` topic, to everyone. The page draws it only when `from.identity` is the robot.
8. **A poor link.** The page caps the top speed at 0.3 while its own `connectionQuality` is `poor`, and sends nothing while it is `lost`; the robot's watchdog stops it then.

## Before you go live

- **A stop that does not depend on the network.** The watchdog stops the robot when commands stop coming, but keep a physical emergency stop on the robot, and limit speed and acceleration in the motor controller as well.
- **Sign-in.** `OPERATOR_PASSCODE` stands in for your sign-in. Check who is signed in in `operatorToken`, take the identity from the session, and decide there who may drive which robot.
- **One secret per robot.** `ROBOT_PASSCODE` is shared by every robot, so any robot could claim any identity. Give each robot its own credential and look up its identity on the server instead of taking it from the request.
- **The robot in the room.** The robot counts as a participant whenever it is in the room. To save minutes, have it join only while an operator wants it, for example when your server tells it to.
- **The camera on the robot.** libvpx encodes in software. Pick a size and frame rate that the robot's processor keeps up with on the weakest network you expect, and measure them during trials.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).

## If it does not work

| What you see | What to do |
| --- | --- |
| `set ...` in the server's log, or `the server is not configured` on the page | Add the variable to `.env` or the service's variables and restart |
| `wrong passcode` | Type the `OPERATOR_PASSCODE` of the server |
| `token server: wrong robot passcode` in the robot's log | Give the robot the server's `ROBOT_PASSCODE` |
| `ffmpeg was not found` | Install ffmpeg, or give its path with `-ffmpeg` |
| `ffmpeg stopped sending video` | Run the ffmpeg command by hand: the camera may not offer that size or frame rate |
| `... is driving robot-07` | Someone else drives; press **Watch**, or wait until they leave |
| `The robot is not in the room` | Start the robot program with the same `-robot` as on the page |
| The page shows no video | The robot program is not running, or it uses another `-robot` |
| `connection_failed` or a long wait | The robot needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests with a made-up secret: the grants, room and lifetime of the robot's and the operators' tokens, the passcodes, one driver per robot while they are in the room (and control passing on when they leave), the commands (clamped, refused), the watchdog, following one controller, stopping while reconnecting, the IVF reader, the ffmpeg arguments, and the robot's token request against a made-up server. No request goes to purpleUMe, and ffmpeg is not started.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [the rtc package](https://pkg.go.dev/github.com/purple-computer/purpleume-go-sdk/rtc), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
