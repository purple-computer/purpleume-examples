# Record a room on your server, in Go

A Go program joins a room as a participant called `recorder` and writes every audio and video track it receives to a file of its own. It runs on your server, and the recordings are yours: purpleUMe does not record rooms, it only delivers the media to this program as it delivers it to everyone else.

| File | What it does |
| --- | --- |
| [`main.go`](main.go) | Mints the recorder's token, joins the room with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), and leaves when the room is empty or on Ctrl+C |
| [`record.go`](record.go) | Reads each track and writes its frames, leaving out video that moderation conceals |
| [`mkv.go`](mkv.go) | Writes Matroska (`.mkv`) without encoding anything again, in pure Go |
| [`mkv_test.go`](mkv_test.go), [`record_test.go`](record_test.go) | Tests, and a check of your recordings that needs no ffmpeg |

## Run it

You need Go 1.26 or later and a purpleUMe account. Something has to publish into the room; the [quickstart](../quickstart/) does.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/go-recorder
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the recorder for the quickstart's room:

   ```sh
   go run . -room quickstart
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**. The recorder shows up in the room and logs a file for the microphone and one for the camera.
5. Press Ctrl+C in the recorder's terminal. It leaves the room and closes the files in `recordings/`.

Open the files with VLC, mpv or `ffplay`. To check them without a player:

```sh
RECORDINGS=recordings go test -run TestRecordings -v
```

| Flag | Default | |
| --- | --- | --- |
| `-room` | required | The room to record |
| `-dir` | `recordings` | Where the files go |
| `-identity` | `recorder` | The recorder's identity; everyone in the room sees it, with the name "Recorder" |
| `-idle` | `1m` | Leave after nobody else has been in the room for this long |

## How it works

1. **Token.** The program runs on your server, so it mints its own token with the API key secret. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new token when the SDK reconnects after the first one has expired.
2. **Tracks.** Every participant and track is reported with a `TrackSubscribed` event, also those that were in the room before the recorder. Each track gets a goroutine that reads it with `ReadSample` until `io.EOF`.
3. **Files.** One file per track, named `<start in ms>-<identity>-<source>-<kind>.mkv`, for example `008341-alice-microphone-audio.mkv`. The media is written as it arrives: Opus for audio, VP8 or H.264 for video, whichever the publisher sends. Nothing is decoded or encoded, so the program needs little CPU.
4. **Time.** Every file counts from the moment the recorder started, so the files of one session line up. To put a participant's camera and microphone into one file:

   ```sh
   ffmpeg -copyts -i 009123-alice-camera-video.mkv -i 008341-alice-microphone-audio.mkv \
     -map 0:v -map 1:a -c:v libx264 -c:a aac alice.mp4
   ```

5. **Video.** A file starts with a keyframe. After lost packets, frames are left out until the next keyframe, and the recorder asks the publisher for one, at most once a second. For a camera sent in several sizes (simulcast) it asks for the largest; the server sends a smaller one when the network needs it.
6. **Moderation.** `record.go` checks `Publication.Concealed()` for every video frame. While it is true, nothing of that track is written; when it is lifted, writing goes on in the same file from the next keyframe, so the file has a gap. Both moments are logged, and so is every moderation event. With the action `blur` the frames keep arriving unblurred, and this check is what keeps them out of the file; with `block` the server sends none. While the account's moderation is paused, video is not analysed and not concealed, so it is written as it arrives; the log says when the pause starts and ends.
7. **Stopping.** Ctrl+C (or `SIGTERM`) leaves the room, which ends every track, and the program waits until each file is closed. The files are written so that they can be played up to the last frame even if the program is killed.

## Before you use it in your application

- **Consent.** Tell the people in the room that they are being recorded, and get their consent where the law requires it, before the recorder joins. They also see it in the list of participants.
- **The files are personal data.** Decide where they are stored, who can open them, how long you keep them and how people can ask for them to be deleted. The file names contain identities.
- **Billing.** The recorder is a participant: it counts towards the room's limits and its minutes cost the same as anyone else's. While it stays, the room stays open; `-idle` makes it leave an empty room. Start it when a meeting starts, for example from a `room.started` [webhook](https://purpleume.com/docs/webhooks/), and run one process per room.
- **Moderation.** Moderation samples frames every one to five seconds, so a file can hold a few seconds of video from just before a flag. Review the recordings of flagged participants before you show them to anyone. While the account's moderation is paused ([the Free plan's monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), or a sign-up under review), nothing is analysed: with the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open` the video is recorded without any check, with `closed` the server holds moderated video back and the file has a gap.
- **Reconnection.** After a short network interruption the recording goes on. If the server starts a new session, the tracks end and come back, and the recorder starts a new set of files with later start times.
- **Picture size.** A publisher sends the size its network allows, so the size can change within one file. Encode the video again, as in the ffmpeg command above, for players and editors that do not handle that.
- **Codecs.** The rtc package delivers Opus, VP8 and H.264. A track in another codec is logged and not recorded.
- **Secret.** Keep `.env` on the server. The recorder needs no open port.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` | Create `.env` with the secret, in the directory you run the program from |
| `unauthorized` | Check that `.env` has the complete secret and that the key has not been revoked |
| The recorder joins, but no file appears | Check that the publisher uses the same room name and the same API key project |
| `nobody else has been in the room` | The recorder left an empty room; start it again when people are in, or raise `-idle` |
| `concealed by moderation` in the log | That video was flagged; the file has a gap until the flag is lifted |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/).
