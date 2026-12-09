# Room to YouTube Live or any RTMP service, in Go

A Go program joins a room as a participant called `broadcast` that only receives, and sends one person's camera and microphone through ffmpeg to YouTube Live, Twitch or any other RTMP ingest. A producer presses **Go live** and **Stop** on a small page; the stream key stays on the server. Everyone in the room gets a `broadcast` message when the stream goes on and off the air, so their page can show an On air badge.

**The worker adds one participant to the room: at 720p that is $0.072 an hour.** With one speaker whose camera is moderated, a broadcast costs about $0.74 an hour, so on the Pro plan the free allowance and the beta credit cover about 134 hours a month during the beta, and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. Viewers on YouTube or Twitch are not participants: purpleUMe does not count them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`main.go`](main.go) | Reads the settings and mints the worker's token |
| [`service.go`](service.go) | While the producer wants to be live, waits until somebody is in the room, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), and leaves on Stop or when the room is empty; `announce()` sends the `broadcast` message |
| [`rtmp.go`](rtmp.go) | Hands the video and the microphone to ffmpeg, which encodes H.264 and AAC and sends FLV over RTMP; keeps the stream key out of the log |
| [`mkv.go`](mkv.go) | Packs the received frames into Matroska for ffmpeg's standard input, without encoding them |
| [`server.go`](server.go), [`index.html`](index.html) | The producer page, `GET /api/broadcast`, `POST /api/broadcast`, `GET /healthz` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image, with ffmpeg 7.1.6 from Debian 13, and the settings for Railway and Render |
| [`service_test.go`](service_test.go), [`mkv_test.go`](mkv_test.go) | Tests that need neither ffmpeg, an RTMP service nor a purpleUMe account |

## Run it

You need Go 1.26 or later, [ffmpeg](https://ffmpeg.org/download.html) with libx264, a purpleUMe account, and a place to stream to. Use Linux or macOS; on Windows, run it in WSL. Something has to publish into the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Get the RTMP address and stream key of your destination. On YouTube: **Create > Go live > Stream**, then copy the stream URL (`rtmp://a.rtmp.youtube.com/live2`) and the stream key.
3. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/room-to-rtmp
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters, and `RTMP_URL` as the address and the key in one: `rtmp://a.rtmp.youtube.com/live2/xxxx-xxxx-xxxx-xxxx`. `ROOM` is already the quickstart's room. Start the worker:

   ```sh
   go run .
   ```

5. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**.
6. Open http://localhost:8080, type the passcode and click **Go live**. Within a few seconds the worker joins the room, logs `on air`, and YouTube Studio shows the stream coming in.
7. Click **Stop**. The worker leaves the room and ffmpeg closes the RTMP connection. End the broadcast in YouTube Studio.

To try it without an account at a streaming service, let ffmpeg play the RTMP server and record what arrives:

```sh
ffmpeg -listen 1 -i rtmp://127.0.0.1:1935/live/test -c copy received.flv
# in .env: RTMP_URL=rtmp://127.0.0.1:1935/live/test
```

From a script, with the same passcode:

```sh
curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"live":true}' http://localhost:8080/api/broadcast
curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"live":false}' http://localhost:8080/api/broadcast
```

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the worker's token on this server |
| `HOST_PASSCODE` | required | 12 or more characters; needed for the producer API |
| `ROOM` | required | The room to broadcast |
| `WATCH` | empty | Identity of the participant to send; empty: whoever shows video first |
| `RTMP_URL` | required | `rtmp://` or `rtmps://` address with the stream key at the end |
| `PORT` | `8080` | Port of the page and the API |

| Flag | Default | |
| --- | --- | --- |
| `-source` | `camera` | `camera`, or `screen` for a screen share |
| `-identity` | `broadcast` | The worker's identity; everyone in the room sees it, with the name "Broadcast" |
| `-max-resolution` | `720p` | The room's maximum resolution, the same as in everyone else's tokens |
| `-size` | `1280x720` | Picture size of the broadcast; smaller pictures are padded, not stretched |
| `-bitrate` | `4500k` | Video bitrate; YouTube suggests 2.5 to 6 Mbit/s for 720p and 1080p at 30 frames a second |
| `-encoder` | `libx264` | H.264 encoder of ffmpeg, for example `h264_nvenc` on an NVIDIA GPU |
| `-idle` | `30s` | Leave after nobody else has been in the room for this long |
| `-poll` | `5s` | How often to ask the REST API whether somebody is in the room |

## How it works

1. **Go live.** `POST /api/broadcast` with `{"live": true}` and the passcode sets what the producer wants. From then on, every 5 seconds the program lists the room's participants with `client.Participants.ListAll`, and joins once somebody else is in: the worker never opens a room by itself, because a room it kept open would cost its minutes.
2. **Token.** The program mints its own token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new one when the SDK has to connect again after the first one has expired.
3. **Tracks.** Every track is reported with a `TrackSubscribed` event. Tracks that are of no use (screen shares when `-source camera`, other people when `WATCH` is set) are unsubscribed at once. For a simulcast camera it asks for the largest layer. The first person whose video arrives goes on air, with their microphone; when their video ends, the next one takes over.
4. **Encoding.** A room carries VP8 or H.264 video and Opus audio; RTMP services take H.264 and AAC in FLV, with keyframes at fixed times. The program passes the frames on as they arrive, packed in Matroska ([`mkv.go`](mkv.go)), and ffmpeg decodes and encodes: one picture size at 30 frames a second, a keyframe every 2 seconds, AAC at 160 kbit/s and 48 kHz ([`ffmpegArgs`](rtmp.go)). Silence is filled in while the microphone sends nothing, so ffmpeg does not wait for it.
5. **The On air message.** When ffmpeg starts and stops, `client.Rooms.SendMessage` (`POST /v1/rooms/{room}/messages`) sends `{"onAir":true}` or `false` on the topic `broadcast` to everyone in the room. A page that connects with `messages: true` shows it; see [messages](https://purpleume.com/docs/messages/).
6. **Gaps.** When no picture arrives for 5 seconds (the camera is off, the person left), ffmpeg ends and closes the RTMP connection. With the next keyframe a new ffmpeg connects again; YouTube and Twitch take a reconnect within their timeout as the same stream.
7. **Moderation.** When a video on air is flagged (`Publication.Concealed()`), the program kills ffmpeg at once, so nothing more of it goes out. It goes on air again when the flag is lifted.
8. **Stop.** `{"live": false}` leaves the room at once. Without Stop, the worker leaves 30 seconds after the room is empty and joins again when somebody comes back, as long as the producer has not pressed Stop.
9. **The stream key.** `RTMP_URL` is read from the environment and given to ffmpeg only. `GET /api/broadcast` does not show it, and ffmpeg's messages pass through a filter that replaces it before they reach the log.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the program and runs it on Debian 13 slim as user 10001. ffmpeg is installed from a fixed day of the Debian archive (snapshot.debian.org), so every build gets version 7.1.6.

- **Railway.** Create a service from this repository with the root directory `room-to-rtmp`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `ROOM`, `RTMP_URL` and, if you want, `WATCH` in the service's variables, and give it a public domain for the producer page.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `room-to-rtmp/render.yaml`. It asks for the same values.

Run one instance per room, with at least one CPU for ffmpeg. `/healthz` answers 200 as long as the web server is up, also while a setting is missing; the page and the log say which.

## Before you go live

- **Consent.** Tell the people in the room that they are broadcast to the public, before you press Go live. They see the worker in the list of participants, and the `broadcast` message lets your page show it.
- **The broadcast is public, and archived.** Removing or banning someone in the room does not reach viewers on YouTube; a flagged video stops at once, but what went out before stays in the service's archive and VOD. Use the delay and the moderation tools of the service if you need them.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), and while a new sign-up is being reviewed. Nothing is flagged then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing and is broadcast unchecked; with `closed`, the server holds it back and the broadcast pauses.
- **One person on screen.** This program sends one camera and that person's microphone. For a panel where everyone is seen and heard, give ffmpeg one input per person and lay them out with its `xstack` and `amix` filters; restart ffmpeg when the set of people changes.
- **Your sign-in.** The passcode stands in for your producers' accounts. In your app, check who is signed in and whether they produce this room before `setLive`.
- **Several destinations.** For YouTube and Twitch at once, give ffmpeg the `tee` muxer, or run one worker per destination with its own identity.
- **The stream key.** Keep `.env` on the server; the Docker image does not contain it. Anyone with the key can stream to your channel: create a new one if it leaks.
- **Billing.** The worker counts towards the room's limits (10 participants on the Free plan) and its minutes cost the same as anyone else's. Set a spending limit in the dashboard.
- **Resolution.** The first participant fixes the room's maximum resolution. If your app puts `1080p` in its tokens, start the worker with `-max-resolution 1080p`, `-size 1920x1080` and a higher `-bitrate`.
- **ffmpeg's license.** Debian's ffmpeg includes libx264, which is licensed under the GPL (version 2 or later). If you distribute the image, check the license terms that apply to it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `not_configured: set ...` | Add the value to `.env` or to the service's variables and restart |
| `wrong passcode` | Type the passcode again |
| The page stays at "waiting for somebody to join the room" | Check that the publisher uses the same room name and an API key of the same project |
| `ffmpeg: exit status 1` with `Connection refused` or `Input/output error` right after `on air` | The RTMP address is wrong, or the service does not accept the key; YouTube also needs a broadcast set up in Studio |
| `ffmpeg was not found` | Install ffmpeg, or give its path with `-ffmpeg` |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; start with the same `-max-resolution` as the other tokens |
| `limit_exceeded` | The room is full: the worker needs a place too |
| `Unknown encoder 'libx264'` | This ffmpeg was built without libx264. Install one with it, or use another encoder with `-encoder` |
| `off air: the video was flagged by moderation` | Nothing more goes out; the broadcast goes on when the flag is lifted |
| `off air: no pictures arrive` | The person turned off the camera, or their network cannot carry video. ffmpeg connects again with the next keyframe |
| YouTube says the stream is not receiving enough video | Raise `-bitrate`, or check that the machine has enough CPU (`-preset veryfast` in [`rtmp.go`](rtmp.go)) |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the token's grants, the settings, the producer API (the passcode, Go live and Stop, a status without the stream key), the choice of tracks, the ffmpeg command, the filter that keeps the stream key out of the log, the waits after errors, and the Matroska that ffmpeg reads. They need neither ffmpeg, an RTMP service nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/).
