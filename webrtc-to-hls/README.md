# Room to HLS, in Go

A Go program joins a room as a participant called `hls` that only receives, turns one person's camera and microphone into an HLS stream with ffmpeg, and serves the stream and a page to watch it. The people on stage talk in the room; any number of viewers watch the stream a few seconds behind, from this server or from a CDN in front of it.

**The converter adds one participant to the room: at 720p that is $0.072 an hour.** With one speaker whose camera is moderated, a stream costs about $0.74 an hour, so on the Pro plan the free allowance and the beta credit cover about 134 hours a month during the beta, and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. HLS viewers are not participants: purpleUMe does not count them, your host or CDN bills their traffic. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`main.go`](main.go) | Reads the settings, mints the converter's token, and starts the web server |
| [`service.go`](service.go) | Waits until somebody is in the room, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), and leaves when the room is empty |
| [`hls.go`](hls.go) | Hands the video and the microphone to ffmpeg, which writes the playlist and the segments; deletes old segments and flagged video |
| [`mkv.go`](mkv.go) | Packs the received frames into Matroska for ffmpeg's standard input, without encoding them |
| [`server.go`](server.go), [`index.html`](index.html) | `GET /` (the page, with [hls.js](https://github.com/video-dev/hls.js) 1.7.4), `GET /hls/index.m3u8` and the segments, `GET /status`, `GET /healthz` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image, with ffmpeg 7.1.6 from Debian 13, and the settings for Railway and Render |
| [`service_test.go`](service_test.go), [`mkv_test.go`](mkv_test.go) | Tests that need neither ffmpeg nor a purpleUMe account |

## Run it

You need Go 1.26 or later, [ffmpeg](https://ffmpeg.org/download.html) with libx264, and a purpleUMe account. Use Linux or macOS; on Windows, run it in WSL. Something has to publish into the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webrtc-to-hls
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`. `ROOM` is already the quickstart's room. Start the converter:

   ```sh
   go run .
   ```

4. Open http://localhost:8080. The page says that nobody is in the room yet.
5. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**. Within a few seconds the converter joins, logs `on air`, and the page at port 8080 plays the camera about 6 to 10 seconds late.
6. Leave the quickstart's room. The converter leaves 30 seconds later and marks the stream as ended.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the converter's token on this server |
| `ROOM` | required | The room to stream |
| `WATCH` | empty | Identity of the participant to stream; empty: whoever shows video first |
| `PORT` | `8080` | Port of the web server |

| Flag | Default | |
| --- | --- | --- |
| `-source` | `camera` | `camera`, or `screen` for a screen share |
| `-identity` | `hls` | The converter's identity; everyone in the room sees it, with the name "HLS stream" |
| `-max-resolution` | `720p` | The room's maximum resolution, the same as in everyone else's tokens |
| `-size` | `1280x720` | Picture size of the stream; smaller pictures are padded, not stretched |
| `-encoder` | `libx264` | H.264 encoder of ffmpeg, for example `h264_nvenc` on an NVIDIA GPU |
| `-dir` | `hls` | Where the playlist and the segments are written |
| `-idle` | `30s` | Leave after nobody else has been in the room for this long |
| `-keep` | `10m` | Delete the ended stream this long after the room ended |
| `-poll` | `5s` | How often to ask the REST API whether somebody is in the room |

## How it works

1. **Waiting.** Every 5 seconds the program lists the room's participants with `client.Participants.ListAll`. A room that is not open answers `not_found`. The converter joins only when somebody else is in: it never opens a room by itself, because a room it kept open would cost its minutes.
2. **Token.** The program mints its own token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new one when the SDK has to connect again after the first one has expired.
3. **Tracks.** Every track is reported with a `TrackSubscribed` event, also those that were there before the converter. Tracks that are of no use (screen shares when `-source camera`, other people when `WATCH` is set) are unsubscribed at once. For a simulcast camera it asks for the largest layer.
4. **Codecs.** A room carries VP8 or H.264 video, whichever the publisher's browser or app sends, and Opus audio. HLS segments in MPEG-TS take H.264 and AAC, not VP8 or Opus, and players need a keyframe at the start of every segment, which a WebRTC sender does not give at fixed times. So ffmpeg decodes and encodes again: H.264 at 30 frames a second and 2.5 Mbit/s, AAC at 128 kbit/s, a keyframe every 2 seconds. The program passes the frames on as they arrive, packed in Matroska ([`mkv.go`](mkv.go)), and fills in silence while the microphone sends nothing, so that ffmpeg does not wait for it.
5. **Segments.** ffmpeg writes 2-second segments and a playlist of the last six. A segment appears under its name only when it is complete. ffmpeg deletes segments that have left the playlist; the program deletes any it missed after 30 seconds.
6. **Gaps.** When the video stops (the person leaves or turns off the camera, nothing arrives for 5 seconds), ffmpeg finishes its last segment and stops. When video comes back, a new ffmpeg goes on with the same playlist, marked as a discontinuity. Without `WATCH`, the next person who shows video takes over.
7. **Moderation.** When a video on air is flagged (`Publication.Concealed()`), the program stops ffmpeg at once and deletes the playlist and every segment. It goes on air again when the flag is lifted.
8. **The end of the room.** When nobody else has been in the room for 30 seconds, the converter leaves and adds `#EXT-X-ENDLIST` to the playlist, so players stop at its last segment. Ten minutes later the files are deleted. The next session of the room starts a new stream.
9. **Serving.** `GET /hls/index.m3u8` and the segments are sent with `Cache-Control` of 1 second and 1 minute, and `Access-Control-Allow-Origin: *`, so that a CDN and players on other sites can use them. Nothing else in the directory is served. `GET /status` says what the program is doing; the page asks it every 2 seconds and loads the stream when it is on air. The page uses the HLS player of Safari and of every browser on iOS and iPadOS, and hls.js elsewhere, loaded from jsDelivr with a fixed version and a hash.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the program and runs it on Debian 13 slim as user 10001. ffmpeg is installed from a fixed day of the Debian archive (snapshot.debian.org), so every build gets version 7.1.6; change `SNAPSHOT` and `FFMPEG_VERSION` together to move on.

- **Railway.** Create a service from this repository with the root directory `webrtc-to-hls`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `ROOM` and, if you want, `WATCH` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `webrtc-to-hls/render.yaml`. It asks for the same values.

Run one instance per room, with at least one CPU for ffmpeg. `/healthz` answers 200 as long as the web server is up, also while the converter waits or cannot join; `/status` and the log say why.

## Before you go live

- **The stream is public.** HLS viewers are not participants: room limits, removing and banning do not apply to them, and anyone with the address can watch. Protect it in front of this program, for example with signed URLs on your CDN or a login on your site. `GET /status` shows the room name and the identity on air; block it at your proxy if that should not be public.
- **Consent.** Tell the people in the room that they are streamed to an audience, before the converter joins. They also see it in the list of participants.
- **A CDN.** Point a CDN at this server and keep its cache times (the playlist for a second, segments for a minute). When moderation flags a video, the program deletes its segments here, but not what a CDN or a player already holds: purge the CDN from `checkConcealed` in [`hls.go`](hls.go).
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), and while a new sign-up is being reviewed. Nothing is flagged then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing and is streamed unchecked; with `closed`, the server holds it back and the stream pauses.
- **Billing.** The converter counts towards the room's limits (10 participants on the Free plan) and its minutes cost the same as anyone else's. It stays while anyone else is in the room, and `-idle` decides how long after. Set a spending limit in the dashboard.
- **Resolution.** The first participant fixes the room's maximum resolution. If your app puts `1080p` in its tokens, start the converter with `-max-resolution 1080p` and `-size 1920x1080`.
- **Several sizes.** This program writes one size. For viewers on slow networks, have ffmpeg write several, for example 1080p, 720p and 360p with `-var_stream_map` and a master playlist, and give it the CPU for that.
- **Delay.** Players start about three segments behind the end, so viewers are 6 to 10 seconds late. For people who need to talk back, keep them in the room. For a few hundred viewers with less delay, [WHEP](https://purpleume.com/docs/whep/) may fit better.
- **ffmpeg's license.** Debian's ffmpeg includes libx264, which is licensed under the GPL (version 2 or later). If you distribute the image, check the license terms that apply to it.
- **The secret.** Keep `.env` on the server; the Docker image does not contain it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `not_configured: set PURPLEUME_API_SECRET` | Create `.env` with the secret, in the directory you run the program from, or set the variable on your host |
| `ffmpeg was not found` | Install ffmpeg, or give its path with `-ffmpeg` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The page keeps saying that nobody is in the room | Check that the publisher uses the same room name and an API key of the same project |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; start with the same `-max-resolution` as the other tokens |
| `limit_exceeded` | The room is full: the converter needs a place too |
| `could not start: the keyframe has no parameter sets` | The H.264 publisher sent a keyframe without SPS and PPS; the program asks for another keyframe and starts with it |
| `Unknown encoder 'libx264'` | This ffmpeg was built without libx264. Install one with it, or use another encoder with `-encoder` |
| `off air: the video was flagged by moderation` | The segments were deleted; the stream goes on when the flag is lifted |
| `off air: no pictures arrive` | The person turned off the camera, or their network cannot carry video. The stream goes on with the next keyframe |
| `[opus] Error parsing Opus packet header.` when a run of ffmpeg ends | Harmless |
| A video track is never streamed | A screen share needs `-source screen`, and with `WATCH` set, only that identity is streamed |
| The page stays at "Waiting for video in the room" | Nobody shows video yet: the camera is off, or it is a screen share |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the token's grants, the settings, the web server (only the playlist and segments are served, with their cache times), the choice of tracks, the ffmpeg command, the end of the playlist, the deletion of old segments, and the Matroska that ffmpeg reads. They need neither ffmpeg nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [WHEP](https://purpleume.com/docs/whep/).
