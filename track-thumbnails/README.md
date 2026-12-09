# Thumbnails of live rooms for a lobby, in Go

A Go program keeps a small JPEG of every live room whose name starts with `ROOM_PREFIX`, and serves a lobby page that shows them with the number of people and a **Join** link. For each room that has somebody in it, a participant called `thumb-bot` joins, receives one video (a screen share first, else a camera) at its smallest simulcast layer, and every 10 seconds hands a keyframe to ffmpeg, which writes a 320-pixel-wide JPEG. It leaves when the room is empty, and drops a picture that moderation conceals.

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The watcher adds one participant to every room it watches: at 720p that is $0.072 an hour per room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 room-hours of watching a month during the beta. The lobby's viewers are not participants. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`watch.go`](watch.go) | `service.run()` lists the open rooms; `watch()` joins one with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc) and leaves it when empty; `onEvent()` and `choose()` keep one video subscribed; `grab()` reads it and makes a thumbnail every interval |
| [`frame.go`](frame.go) | The keyframe to ffmpeg: VP8 in IVF, H.264 as Annex B with its SPS and PPS; the ffmpeg command |
| [`thumbs.go`](thumbs.go) | The latest JPEG of each room in a directory, and what the page shows next to it |
| [`main.go`](main.go), [`index.html`](index.html) | The settings, `GET /` (the lobby), `GET /api/rooms`, `GET /thumbnails/{room}.jpg`, `GET /healthz` |
| [`thumbs_test.go`](thumbs_test.go) | Tests that need neither ffmpeg nor a purpleUMe account |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image, with ffmpeg 7.1.6 from Debian 13, and the settings for Railway and Render |

## Run it

You need Go 1.26 or later, [ffmpeg](https://ffmpeg.org/download.html) and a purpleUMe account. Somebody has to show video in a room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/track-thumbnails
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`. `ROOM_PREFIX` is already `quickstart`, the quickstart's room. Start the program:

   ```sh
   go run .
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**.
5. Open http://localhost:8080. Within 15 seconds the room appears; a few seconds later it shows the camera, and the picture changes every 10 seconds.
6. Leave the quickstart's room. The watcher leaves 20 seconds later, and the room goes from the lobby.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the watcher's tokens on this server |
| `ROOM_PREFIX` | required | Only rooms whose name starts with this are watched |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `THUMB_EVERY` | `10s` | How often a thumbnail is made, 2 seconds or more |
| `THUMB_DIR` | `thumbnails` | Where the JPEGs go (`/tmp/thumbnails` in the image) |
| `FFMPEG` | `ffmpeg` | The ffmpeg program |
| `PORT` | `8080` | Port of the lobby and the API |

## How it works

1. **Finding rooms.** Every 15 seconds `client.Rooms.ListAll` lists the project's open rooms with their participant counts. A room whose name has the prefix and somebody in it other than the watcher gets a watcher. The watcher never opens a room by itself.
2. **Token.** For each room the program mints a token with `purpleume.NewTokenMinter(secret).Mint` for the identity `thumb-bot`. The grants are written out: it may receive, but not publish or send messages.
3. **One video.** It joins with `rtc.Connect(..., &rtc.Options{Subscribe: rtc.SubscribeNone})`, so nothing arrives unasked. On every `TrackPublished`, `TrackUnpublished` and `ParticipantLeft`, `choose()` looks at everyone's publications and subscribes to the best one with `room.Subscribe`: a screen share, else the first camera. When that track ends, it moves to the next one. On `TrackSubscribed` it asks for the smallest simulcast layer with `SetQuality(rtc.QualityLow)`: a 320-pixel picture does not need more.
4. **Keyframes.** `grab()` reads the track with `ReadSample` all the time, so the SDK's buffer never overflows. When a thumbnail is due, it waits for a keyframe, the only kind of frame a decoder can start from, and asks the publisher for one with `RequestKeyframe` at most once a second. An H.264 keyframe without its SPS and PPS gets the last ones seen in front.
5. **Decoding.** The keyframe goes to an ffmpeg process on standard input, VP8 wrapped in IVF and H.264 as it is, and ffmpeg writes one JPEG, 320 pixels wide, on standard output. It needs no encoder of video, only ffmpeg's VP8 and H.264 decoders.
6. **Storing.** The JPEG replaces `thumbnails/<room>.jpg` through a temporary file and a rename, so the page never gets half a picture. `GET /api/rooms` lists the rooms with the participant count (without the watcher), the file and when it was made; the page adds that time to the image address, so browsers and a CDN fetch each new picture once.
7. **Moderation.** When the chosen video is concealed by moderation (`Publication.Concealed()`, checked on every moderation event and before each thumbnail), the picture is deleted at once and no new one is made until the flag is lifted.
8. **Leaving.** When nobody else has been in the room for 20 seconds, or the room ends, the watcher leaves and deletes the room's picture.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `track-thumbnails`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `ROOM_PREFIX` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `track-thumbnails/render.yaml`. It asks for the same values.

Run one instance: a second would join every room as well. `/healthz` answers 200 as long as the web server is up, also while a setting is missing; the log says which.

## Before you go live

- **Tell people.** The lobby shows people's faces outside the call. Say so where they join, use the prefix only for rooms that are meant to be listed, and let hosts choose a room name without it.
- **Hide the watcher.** Everyone in the room sees `thumb-bot` in the participant list. Filter identities that start with `thumb-` out of your call UI.
- **The lobby is public.** Anyone who can open the page sees the pictures. Put it behind your sign-in, or serve the JPEGs from storage with signed addresses.
- **Moderation.** Moderation samples video every few seconds, so a picture made just before a flag can show for up to one interval; the next moderation event deletes it. While the account's moderation is paused, nothing is concealed. A picture you keep is yours to handle.
- **Webhooks instead of polling.** For many rooms, start a watcher on the `room.started` [webhook](https://purpleume.com/docs/webhooks/) and stop it on `room.finished` instead of listing rooms every 15 seconds.
- **Storage and CDN.** For more than one instance of the lobby, upload the JPEG to object storage under a fixed key per room and serve it through a CDN with a short cache time.
- **Billing.** Each watched room has one more participant, counted towards its limit (10 on the Free plan) and billed like anyone else. Set a spending limit in the dashboard.
- **The secret.** Keep `.env` on the server; the Docker image does not contain it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` or `set ROOM_PREFIX` | Add it to `.env` or to the service's variables and restart |
| `ffmpeg was not found` | Install ffmpeg, or give its path in `FFMPEG` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| A room never appears | Its name does not start with `ROOM_PREFIX`, nobody is in it, or the page uses an API key of another project |
| "No picture yet" stays | Nobody in the room shows video, or the camera is off |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `limit_exceeded` | The room is full: the watcher needs a place too |
| `ffmpeg: ... Invalid data` | A broken keyframe; the next interval tries again |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the IVF wrapper (with the size read from the VP8 keyframe), the ffmpeg command, adding SPS and PPS to an H.264 keyframe, the choice of rooms, the thumbnail store (atomic replace, removal, counts without the watcher, rooms that closed), the routes (only thumbnail files are served), the watcher's grants and the settings. They need neither ffmpeg nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [simulcast](https://purpleume.com/docs/simulcast/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
