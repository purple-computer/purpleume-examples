# Record rooms to S3 or R2, in Go

A Go service records purpleUMe rooms and puts the recordings in an Amazon S3 bucket, or in Cloudflare R2. Your application's server asks it to record a room; it joins as a participant called `recorder` that only receives, writes every audio and video track to a file of its own, and when the room is over, uploads the files with a manifest that says whose each file is and when it starts. purpleUMe does not record rooms: it delivers the media to this program as it delivers it to everyone else, and the recordings are yours.

**The recorder adds one participant to the room: at 720p that is $0.072 an hour.** Nothing is decoded or encoded, so a small instance records several rooms. Your storage provider bills the bucket. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`main.go`](main.go) | Reads the settings and starts the web server |
| [`server.go`](server.go) | `POST /recordings` (start), `GET /recordings/{room}` (state and object keys), `GET /healthz`; one recording per room, uploads after it, deletes the local files once they are in the bucket |
| [`session.go`](session.go) | Mints the recorder's token, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), tells the room that recording is on, leaves when the room is empty, and writes the manifest |
| [`record.go`](record.go), [`mkv.go`](mkv.go) | Writes each track to Matroska (`.mkv`) as it arrives, leaving out video that moderation conceals (from [go-recorder](../go-recorder/)) |
| [`s3.go`](s3.go) | Uploads with the [AWS SDK for Go v2](https://github.com/aws/aws-sdk-go-v2): large files in parts, the manifest last |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image and the settings for Railway and Render |
| [`server_test.go`](server_test.go), [`s3_test.go`](s3_test.go), [`mkv_test.go`](mkv_test.go), [`record_test.go`](record_test.go) | Tests with a stand-in for the S3 API; they need neither a bucket nor a purpleUMe account |

## Run it

You need Go 1.26 or later, a purpleUMe account, and an S3 bucket or an R2 bucket with an access key that may write to it. Something has to publish into the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/s3-recording
   cp .env.example .env
   ```

3. Put in `.env`:
   - `PURPLEUME_API_SECRET`: the secret.
   - `RECORDER_PASSCODE`: a long random value, for example from `openssl rand -hex 32`. Whoever sends it can start recordings.
   - For **Amazon S3**: `S3_BUCKET`, `S3_REGION` (the bucket's region), and `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` of an IAM user that may `s3:PutObject` in the bucket.
   - For **Cloudflare R2**: create an R2 API token with "Object Read & Write" on the bucket, and set `S3_BUCKET`, `S3_REGION=auto`, `S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com`, and the token's access key id and secret as `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`.
4. Start the service:

   ```sh
   go run .
   ```

5. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**.
6. Ask the service to record the quickstart's room:

   ```sh
   curl -X POST http://localhost:8080/recordings \
     -H "Authorization: Bearer $RECORDER_PASSCODE" \
     -d '{"room":"quickstart"}'
   ```

   The recorder shows up in the room and logs a file for the microphone and one for the camera.
7. Leave the quickstart's room. A minute later the recorder leaves too and uploads. Ask for the keys:

   ```sh
   curl http://localhost:8080/recordings/quickstart -H "Authorization: Bearer $RECORDER_PASSCODE"
   ```

   ```json
   {"room":"quickstart","state":"uploaded","session":"20261209T124527Z","keys":[
     "recordings/quickstart/20261209T124527Z/003338-alice-microphone-audio.mkv",
     "recordings/quickstart/20261209T124527Z/003744-alice-camera-video.mkv",
     "recordings/quickstart/20261209T124527Z/manifest.json"]}
   ```

Open the files with VLC, mpv or `ffplay`. To check downloaded files without a player: `RECORDINGS=<folder> go test -run TestRecordings -v`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the recorder's token on this server |
| `RECORDER_PASSCODE` | required | What your server sends as `Authorization: Bearer ...` |
| `S3_BUCKET` | required | The bucket |
| `S3_REGION` | `us-east-1` | The bucket's region; `auto` for R2 |
| `S3_ENDPOINT` | empty | Empty for Amazon S3; the R2 address, or another S3-compatible store's |
| `S3_PREFIX` | `recordings/` | The start of every object key |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | required outside AWS | The access key. On AWS, the role of the machine works too |
| `PORT` | `8080` | Port of the web server |

| Flag | Default | |
| --- | --- | --- |
| `-idle` | `1m` | Leave after nobody else has been in the room for this long |
| `-dir` | the system's temporary folder | Where the files wait until they are uploaded |
| `-identity` | `recorder` | The recorder's identity; everyone in the room sees it, with the name "Recorder" |
| `-max` | `10` | Recordings at the same time |

## How it works

1. **Starting.** Your server sends `POST /recordings` with the room's name and the passcode, for example when a host presses Record, or from a `room.started` [webhook](https://purpleume.com/docs/webhooks/). The service answers `202` at once and records in the background. A room already being recorded answers `409`.
2. **Token.** The service mints the recorder's token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new one when the SDK reconnects after the first one has expired.
3. **The notice.** Once in the room, the service sends `{"recording":true}` on the topic `recording` with `client.Rooms.SendMessage`, and `{"recording":false}` before it leaves. A page that connects with `messages: true` gets it as a `message` event and can show that the room is being recorded. People also see the recorder in the list of participants.
4. **Tracks.** Every track is reported with a `TrackSubscribed` event, also those that were there before the recorder. Each gets a goroutine that reads it with `ReadSample` and writes it to its own Matroska file, named `<start in ms>-<identity>-<source>-<kind>.mkv`. The media is kept as it arrives (Opus, VP8 or H.264), so the program needs little CPU. For a simulcast camera it asks for the largest layer.
5. **Moderation.** Video that moderation conceals (`Publication.Concealed()`) is not written; writing goes on from the next keyframe once it is lifted, as in [go-recorder](../go-recorder/#how-it-works).
6. **The end of the room.** When nobody else has been in the room for a minute, the recorder leaves. Every track ends, each file is closed, and `manifest.json` is written: the room, the session's start and end, and for each file its identity, source, kind, codec, first and last moment (in milliseconds from the session's start, so the files line up), the wall-clock time of its first frame, frames and bytes.
7. **Uploading.** The files go to `<S3_PREFIX><room>/<session>/` with the AWS SDK's transfer manager: a file above 8 MiB goes up in parts, four at a time, and a failed part is sent again rather than the whole file. The manifest goes last, so a session with a `manifest.json` in the bucket is complete. The local files are deleted once everything is up, and kept when anything failed. The client asks for checksums only where S3 requires them, because R2 and other S3-compatible stores do not all take the newer ones the SDK sends by default.
8. **Stopping.** On `SIGTERM` (a redeploy), recordings in progress leave their rooms and upload what they have before the program exits.

## Deploy it

The [`Dockerfile`](Dockerfile) builds a static binary and runs it on distroless as a user other than root. `GET /healthz` answers 200 while the web server is up, also when settings are missing; the log says what is missing.

- **Railway.** Create a service from this repository with the root directory `s3-recording`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set the variables of `.env.example` in the service's variables. Your server reaches it on its private network address, or give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `s3-recording/render.yaml`. It asks for the same values.

Run one instance: the state of each recording lives in the instance that records it. Give the disk room for every track of the busiest rooms you record at the same time, until the upload.

## Before you go live

- **Consent.** Tell the people in the room that they are being recorded, and get their consent where the law requires it, before you start the recorder. Show the `recording` message in your pages.
- **The recordings are personal data.** Keep the bucket private. Store the object keys with the meeting in your database and hand out short-lived presigned URLs to the people allowed to see a recording. Add a lifecycle rule that deletes or archives recordings after the period you promise. The keys contain room names and identities.
- **Who may record.** `RECORDER_PASSCODE` is for your server, never for a browser. Check in your server who may record which room before you call this service, and keep the service on a private network when your platform has one.
- **Billing.** The recorder is a participant: it counts towards the room's limits (10 participants on the Free plan) and its minutes cost the same as anyone else's. While it stays, the room stays open; `-idle` decides how long after the last person leaves. Set a spending limit in the dashboard.
- **Moderation.** Moderation samples frames every one to five seconds, so a file can hold a few seconds of video from just before a flag. While the account's moderation is paused ([the Free plan's monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), or a sign-up under review), video is not analysed and is recorded as it arrives. Review the recordings of flagged participants before you show them to anyone.
- **Long rooms.** The files are uploaded when the room is over. For sessions of many hours, upload as you go: close a file every so often and upload it while the next one is written.
- **One watchable video.** The files are per track. To put a participant's camera and microphone into one file, run ffmpeg after the upload, for example from an S3 event: `ffmpeg -copyts -i camera.mkv -i microphone.mkv -map 0:v -map 1:a -c:v libx264 -c:a aac out.mp4`. The manifest's `startMs` lines up the tracks of different people.
- **Resolution.** A publisher sends the size its network allows, so the size can change within one file. Encode the video again for players and editors that do not handle that.
- **The secrets.** Keep `.env` on the server; the Docker image does not contain it. Give the access key only `s3:PutObject` on the bucket (and the prefix).

## If it does not work

| What you see | What to do |
| --- | --- |
| `not configured: set ...` in the log | Set the variable in `.env`, or in the service's variables |
| `401 unauthorized` | Send `Authorization: Bearer <RECORDER_PASSCODE>`, the same value as the service's |
| `409 already recording this room` | The room's last recording is still running or uploading. `GET /recordings/{room}` says which |
| `unauthorized` in the log, from purpleUMe | Check that the secret is complete and that the key has not been revoked |
| The recorder joins, but no file appears | Check that the publisher uses the same room name and an API key of the same project |
| `limit_exceeded` | The room is full: the recorder needs a place too |
| `room_resolution_mismatch` | The room was opened with a maximum resolution other than 720p; add the same `MaxResolution` to the token in [`session.go`](session.go) |
| `AccessDenied` | The access key may not write to the bucket, or the bucket name or region is wrong |
| `SignatureDoesNotMatch` with R2 | Use `S3_REGION=auto`, and the access key id and secret of the R2 API token, not the token itself |
| `the files stay in ...` | The upload failed; the files are on the instance's disk. Fix the bucket settings and upload them by hand, or start the next recording |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the recorder's token and grants, the passcode, the room name, one recording at a time per room, a whole recording with a stand-in for joining (the upload of every file, the manifest last, the local files deleted, kept after a failed upload), the S3 requests (one PutObject for a small file, a multipart upload for a large one, signed with the access key) against a stand-in for the S3 API, the choice of frames to write, and the Matroska files. They need neither a bucket nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/).
