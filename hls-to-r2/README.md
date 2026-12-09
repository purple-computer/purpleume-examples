# Room to HLS on Cloudflare R2, in Go

A Go program joins a room as a participant called `hls` that only receives, turns one person's camera and microphone into HLS with ffmpeg, and uploads every segment and the playlist to a [Cloudflare R2](https://developers.cloudflare.com/r2/) bucket. Viewers play the stream from the bucket's custom domain, through Cloudflare's cache, so their number does not load this program. When the room ends, the playlist is closed and stays in the bucket as the recording, at the same address.

**The converter adds one participant to the room: at 720p that is $0.072 an hour.** With one speaker whose camera is moderated, a stream costs about $0.74 an hour, so on the Pro plan the free allowance and the beta credit cover about 134 hours a month during the beta, and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card. HLS viewers are not participants: purpleUMe does not count them; R2 bills storage and requests, not egress. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`main.go`](main.go) | Reads the settings, mints the converter's token, and starts the web server |
| [`service.go`](service.go) | Waits until somebody is in the room, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), gives each session its own folder in the bucket, and leaves when the room is empty |
| [`hls.go`](hls.go) | Hands the video and the microphone to ffmpeg, which writes the playlist and the segments; `upload()` puts them into R2, segments first; deletes the session's objects when moderation flags the video |
| [`s3.go`](s3.go) | A small client for R2's S3-compatible API: `PUT` and `DELETE`, signed with AWS Signature Version 4 |
| [`mkv.go`](mkv.go) | Packs the received frames into Matroska for ffmpeg's standard input, without encoding them |
| [`server.go`](server.go), [`index.html`](index.html) | `GET /` (a page that plays the playlist from R2, with [hls.js](https://github.com/video-dev/hls.js) 1.7.4), `GET /status`, `GET /healthz` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image, with ffmpeg 7.1.6 from Debian 13, and the settings for Railway and Render |
| [`service_test.go`](service_test.go), [`s3_test.go`](s3_test.go), [`mkv_test.go`](mkv_test.go) | Tests with a stand-in for the S3 API; they need neither ffmpeg, R2 nor a purpleUMe account |

## Run it

You need Go 1.26 or later, [ffmpeg](https://ffmpeg.org/download.html) with libx264, a Cloudflare account with R2, and a purpleUMe account. Use Linux or macOS; on Windows, run it in WSL. Something has to publish into the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In Cloudflare, create an R2 bucket. Under **Settings**, connect a custom domain (or, to try it out, allow the `r2.dev` address), and add a CORS policy that allows `GET` from the origins of your player pages (`http://localhost:8080` for this one). Under **R2 > Manage API tokens**, create a token with **Object Read & Write** on this bucket, and copy its access key id and secret access key.
3. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/hls-to-r2
   cp .env.example .env
   ```

4. Put the purpleUMe secret in `.env` as `PURPLEUME_API_SECRET`, and the R2 values as `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_PUBLIC_URL` (the custom domain, `https://...`). `ROOM` is already the quickstart's room. Start the converter:

   ```sh
   go run .
   ```

5. Open http://localhost:8080. The page says that nobody is in the room yet.
6. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**. Within a few seconds the converter joins and logs `on air`; segments appear in the bucket under `live/quickstart/<start time>/`, and the page plays the camera from R2 about 6 to 10 seconds late.
7. Leave the quickstart's room. The converter leaves 30 seconds later, adds `#EXT-X-ENDLIST` to the playlist and uploads it once more. The page now plays the recording from the start.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the converter's token on this server |
| `ROOM` | required | The room to stream |
| `WATCH` | empty | Identity of the participant to stream; empty: whoever shows video first |
| `R2_ACCOUNT_ID` | required | Your Cloudflare account id; the endpoint is `https://<id>.r2.cloudflarestorage.com` |
| `R2_BUCKET` | required | The bucket |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | required | An R2 API token with Object Read & Write on the bucket |
| `R2_PUBLIC_URL` | required | The bucket's public address; `GET /status` gives players `<R2_PUBLIC_URL>/<key>` |
| `R2_ENDPOINT` | empty | Another S3-compatible store instead of R2 (path-style addresses); then `R2_ACCOUNT_ID` is not needed |
| `PORT` | `8080` | Port of the web server |

| Flag | Default | |
| --- | --- | --- |
| `-prefix` | `live` | First part of every key: `<prefix>/<room>/<session start in UTC>/` |
| `-source` | `camera` | `camera`, or `screen` for a screen share |
| `-identity` | `hls` | The converter's identity; everyone in the room sees it, with the name "Live stream" |
| `-max-resolution` | `720p` | The room's maximum resolution, the same as in everyone else's tokens |
| `-size` | `1280x720` | Picture size of the stream; smaller pictures are padded, not stretched |
| `-encoder` | `libx264` | H.264 encoder of ffmpeg, for example `h264_nvenc` on an NVIDIA GPU |
| `-dir` | `work` | Where ffmpeg writes before the upload; uploaded segments are deleted from it |
| `-idle` | `30s` | Leave after nobody else has been in the room for this long |
| `-poll` | `5s` | How often to ask the REST API whether somebody is in the room |

## How it works

1. **Waiting.** Every 5 seconds the program lists the room's participants with `client.Participants.ListAll`. A room that is not open answers `not_found`. The converter joins only when somebody else is in: a room it kept open by itself would cost its minutes.
2. **Token.** The program mints its own token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new one when the SDK has to connect again after the first one has expired.
3. **Tracks.** Every track is reported with a `TrackSubscribed` event, also those that were there before the converter. Tracks that are of no use (screen shares when `-source camera`, other people when `WATCH` is set) are unsubscribed at once. For a simulcast camera it asks for the largest layer.
4. **Codecs.** A room carries VP8 or H.264 video and Opus audio. HLS segments in MPEG-TS take H.264 and AAC, and players need a keyframe at the start of every segment. So ffmpeg decodes and encodes again: H.264 at 30 frames a second and 2.5 Mbit/s, AAC at 128 kbit/s, a keyframe every 2 seconds.
5. **One folder per session.** Each time the converter joins, the keys start with `live/<room>/<start time>/`. The playlist is of the type `EVENT`: it keeps every segment from the start of the session.
6. **Upload.** Every half second, `upload()` in [`hls.go`](hls.go) puts each finished segment into R2 (`video/mp2t`, `Cache-Control: public, max-age=31536000, immutable`) and deletes it from the working folder, then the playlist if it changed (`application/vnd.apple.mpegurl`, `max-age=1`). A playlist is uploaded only when every segment it lists is in the bucket, so a player never asks for a segment that is not there. A failed request is tried again at the next pass.
7. **Gaps.** When the video stops for 5 seconds, ffmpeg finishes its last segment and stops; when video comes back, a new ffmpeg goes on with the same playlist, marked as a discontinuity.
8. **Moderation.** When a video on air is flagged (`Publication.Concealed()`), the program stops ffmpeg at once and deletes the session's playlist and segments, locally and in R2. It goes on air again when the flag is lifted.
9. **The end of the room.** When nobody else has been in the room for 30 seconds, the converter leaves, adds `#EXT-X-ENDLIST` and uploads the playlist a last time. Players stop at the last segment, and the same address now plays the whole session on demand.
10. **The page.** `GET /status` says what the program is doing and gives the playlist's public address. The page asks it every 2 seconds and plays the playlist from R2 with Safari's own HLS player or with hls.js, loaded from jsDelivr with a fixed version and a hash.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the program and runs it on Debian 13 slim as user 10001. ffmpeg is installed from a fixed day of the Debian archive (snapshot.debian.org), so every build gets version 7.1.6.

- **Railway.** Create a service from this repository with the root directory `hls-to-r2`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `ROOM`, the five `R2_*` values and, if you want, `WATCH` in the service's variables. A public domain is needed only for the page and `/status`.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `hls-to-r2/render.yaml`. It asks for the same values.

Run one instance per room, with at least one CPU for ffmpeg. `/healthz` answers 200 as long as the web server is up, also while the converter waits or a setting is missing; `/status` and the log say why.

## Before you go live

- **The stream is public.** HLS viewers are not participants: room limits, removing and banning do not apply to them, and anyone with the address can watch. To restrict it, put a [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) policy or a Worker that checks signed URLs in front of the custom domain. `GET /status` shows the room name and the identity on air; block it at your proxy if that should not be public.
- **Consent.** Tell the people in the room that they are streamed and recorded, before the converter joins. They also see it in the list of participants.
- **Cache rules.** The custom domain caches what the `Cache-Control` headers say. Check that a cache rule does not override them for `.m3u8`, or players see a stale playlist.
- **Moderation and the cache.** When moderation flags a video, the program deletes its objects in R2, but not what Cloudflare's cache or a player already holds: purge the cache from `checkConcealed` in [`hls.go`](hls.go), with the Cloudflare API.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), and while a new sign-up is being reviewed. Nothing is flagged then. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing and is streamed unchecked; with `closed`, the server holds it back and the stream pauses.
- **Retention.** Every session stays in the bucket. Add an [object lifecycle rule](https://developers.cloudflare.com/r2/buckets/object-lifecycles/) on the prefix `live/` that deletes objects after the time your product promises.
- **The keys.** The R2 token can write the whole bucket. Use a bucket for streams only, and keep `.env` on the server; the Docker image does not contain it.
- **Billing.** The converter counts towards the room's limits (10 participants on the Free plan) and its minutes cost the same as anyone else's. Set a spending limit in the dashboard.
- **Resolution.** The first participant fixes the room's maximum resolution. If your app puts `1080p` in its tokens, start the converter with `-max-resolution 1080p` and `-size 1920x1080`.
- **Delay.** Players start about three segments behind the end, so viewers are 6 to 10 seconds late. For people who need to talk back, keep them in the room.
- **ffmpeg's license.** Debian's ffmpeg includes libx264, which is licensed under the GPL (version 2 or later). If you distribute the image, check the license terms that apply to it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `not_configured: set R2_...` | Add the value to `.env` or to the service's variables and restart |
| `upload: PUT ...: 403 ... (tried again)` | The R2 token is wrong, revoked, or has no write access to this bucket |
| `upload: PUT ...: 404 ... NoSuchBucket` | Check `R2_BUCKET` and `R2_ACCOUNT_ID` |
| The page says `Live` but stays black, and the browser console shows a CORS error | Add a CORS policy on the bucket that allows `GET` from the page's origin |
| The page plays an old part of the stream | A cache rule keeps the playlist longer than a second; let `Cache-Control` decide |
| `ffmpeg was not found` | Install ffmpeg, or give its path with `-ffmpeg` |
| `unauthorized` | Check that the purpleUMe secret is complete and that the key has not been revoked |
| The page keeps saying that nobody is in the room | Check that the publisher uses the same room name and an API key of the same project |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; start with the same `-max-resolution` as the other tokens |
| `limit_exceeded` | The room is full: the converter needs a place too |
| `Unknown encoder 'libx264'` | This ffmpeg was built without libx264. Install one with it, or use another encoder with `-encoder` |
| `off air: the video was flagged by moderation` | The session's objects were deleted; the stream goes on when the flag is lifted |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the request signing (the example of the Amazon S3 documentation must give the same signature), the upload against a stand-in for the S3 API (segments before the playlist, the content types and cache times, a playlist that waits for its segments, a failed upload tried again, the deletion of a flagged session), the keys of a session, the token's grants, the settings, the choice of tracks, the ffmpeg command, the end of the playlist, and the Matroska that ffmpeg reads. They need neither ffmpeg, R2 nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
