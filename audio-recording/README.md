# Record the audio of a room, per speaker, in Go

A Go program joins a room as a participant called `recorder` that receives audio only, and writes each speaker's microphone to an Ogg Opus file of its own, straight from the packets the room carries: nothing is decoded or encoded. Every file starts at the moment the recording started and ends when it stopped, with silence where that person said nothing, so the files line up in an audio editor for a podcast, an interview or per-speaker transcription. A host starts and stops it from a small page, and every page in the room gets a `recording` message.

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The recorder adds one participant to the room while it records: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 recorder-hours a month in 720p rooms during the beta. purpleUMe does not store the recordings: the files are on your server. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`recorder.go`](recorder.go) | `onEvent()` keeps the microphones and reads each with `ReadSample`; `join()` checks that somebody is in the room, mints the token and connects with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc); `run()` leaves on Stop, in an empty room or when the room ends; `announce()` sends the `recording` message |
| [`speaker.go`](speaker.go) | One file per speaker on the shared timeline: silence before the first word, during gaps and up to the end |
| [`ogg.go`](ogg.go) | An Ogg Opus writer (RFC 7845) in pure Go |
| [`main.go`](main.go), [`index.html`](index.html) | The settings, the host page and the API: `POST /api/recordings`, `POST /api/recordings/stop`, `GET /api/recordings`, the downloads, `GET /healthz` |
| [`recording_test.go`](recording_test.go) | Tests of the Ogg pages, the timeline, the manifest, the token, the passcode and the routes |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image (a static binary on distroless) and the settings for Railway and Render |

## Run it

You need Go 1.26 or later and a purpleUMe account. Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-recording
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `HOST_PASSCODE` of at least 12 characters. Start the recorder:

   ```sh
   go run .
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both.
5. Open http://localhost:8080, type the passcode, keep the room `quickstart` and click **Start recording**. The recorder shows up in the quickstart's participant list and logs a file per speaker. Talk for a while; leave in one tab and join again after a few seconds.
6. Click **Stop**. The recording appears in the list with a button per speaker; each downloads that person's `.ogg`. The files are also in `recordings/<room>-<time>/`, with `manifest.json`.

Play the files with VLC, mpv, `ffplay` or any browser, or open them together in Audacity or Reaper: they have the same length and line up. For an editor that does not open Opus:

```sh
ffmpeg -i alice.ogg -ar 48000 alice.wav
```

From a script, with the same passcode:

```sh
curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/recordings
curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/recordings/stop
```

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the recorder's token on this server |
| `HOST_PASSCODE` | required | 12 or more characters; needed for every API call and download |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens: `audio` for an audio-only show |
| `RECORD_DIR` | `recordings` | Where the recordings go (`/data/recordings` in the image) |
| `IDLE` | `30s` | Stop after nobody else has been in the room for this long |
| `PORT` | `8080` | Port of the page and the API |

## How it works

1. **Starting.** `POST /api/recordings` with a room lists the room's participants with `client.Participants.ListAll`. If nobody is in it (a room that is not open answers `not_found`), it answers 409: the recorder never opens a room by itself. One recording runs per room at a time.
2. **Token.** The program mints the recorder's token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. It joins with `rtc.Connect(..., &rtc.Options{Subscribe: rtc.SubscribeAudio})`, so video never reaches it. `GetToken` mints a new token when the SDK reconnects after the first one has expired.
3. **Tracks.** Every audio track is reported with a `TrackSubscribed` event, also those of people who were there first. `onEvent()` keeps microphones and unsubscribes the rest (the sound of a screen share). A goroutine reads each with `ReadSample`, one Opus packet at a time in order, until `io.EOF`.
4. **Files.** One file per identity, `<identity>.ogg` (characters other than letters, digits, `_` and `-` become `_`). A person who leaves and comes back, or reconnects, goes on in the same file. The packets go into Ogg pages as they are: Opus at 48 kHz, one page per packet, the granule position counting samples. The room already carries Opus, so the program needs little CPU.
5. **One timeline.** Each packet is placed by the time it arrived, counted from the start of the recording. When a file is more than 200 ms behind that place (before the first word, while muted, while away), 20 ms Opus silence frames fill the gap; smaller differences are network jitter and are left alone. At Stop, every file is padded to the end, so all files have the length of the recording.
6. **The recording message.** On start and stop, `client.Rooms.SendMessage` (`POST /v1/rooms/{room}/messages`) sends `{"recording":true,"id":"..."}` or `false` on the topic `recording` to everyone in the room. A page that connects with `messages: true` shows it; see [messages](https://purpleume.com/docs/messages/).
7. **Stopping.** Stop, 30 seconds of an empty room, or the end of the room leaves the room, which ends every track; the program waits for every file to be complete and writes `manifest.json`: the room, the start and end times, and per speaker the identity, the name, the file, when they were first heard and the length.
8. **Downloads.** `GET /api/recordings` lists the finished recordings from their manifests and the rooms being recorded now. `GET /api/recordings/{id}/{file}` serves only names the recorder writes, of finished recordings. The page fetches them with the passcode in a header, never in an address.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `audio-recording`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables, add a volume at `/data`, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `audio-recording/render.yaml`. It asks for the same values. Add a disk at `/data` on a paid instance type (see the comment in the file).

Run one instance: the recordings are files on it. `/healthz` answers 200 as long as the web server is up, also while a setting is missing; the log and the page say which.

## Before you go live

- **Consent.** Tell the guests before you record and keep showing it: the `recording` message is there for that, and the recorder is in everyone's participant list. Get consent where the law requires it.
- **Storage.** Without a disk or a volume, a redeploy deletes the recordings. For more than one instance, upload each recording to object storage when `run()` has written the manifest, and serve downloads from there.
- **The files are personal data.** Voices are personal data, and the file names contain identities. Decide who can download them, how long you keep them and how people ask for deletion.
- **Your sign-in.** The passcode stands in for your hosts' accounts. In your app, check who is signed in and whether they host this room before `rc.start`.
- **Quality.** Each file is what the room received: a guest's microphone and connection decide how they sound, and packets lost on the way stay lost. Ask guests to wear headphones: echo cancellation can thin out a voice when a loudspeaker plays next to the microphone.
- **When nobody stops it.** The recording ends 30 seconds after the room is empty (`IDLE`). To finish without the page, call `POST /api/recordings/stop` from a `room.finished` [webhook](https://purpleume.com/docs/webhooks/).
- **Billing.** The recorder counts towards the room's limit (10 on the Free plan) and its minutes cost like anyone else's. Set a spending limit in the dashboard.
- **The secret.** Keep `.env` on the server; the Docker image does not contain it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` or `set HOST_PASSCODE to 12 or more characters` | Add it to `.env` or to the service's variables and restart |
| `wrong passcode` | Type the passcode again |
| `nobody is in the room` | Join the room first; check that the page uses the same room name and an API key of the same project |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `limit_exceeded` | The room is full: the recorder needs a place too |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| A file is all silence | That person's microphone was muted or sent nothing while recording |
| `could not send the recording message` | The recording goes on; the pages did not get the notice |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the Ogg Opus pages (checksums, granule positions, the header packets, the end of the stream, a packet longer than 255 bytes), a speaker's timeline (a second of silence before the first word, jitter that is not a gap, three muted seconds filled, padding to the end), the file names and the manifest, the recorder's grants, the settings, and the routes (the passcode on every API route, room names, downloads of finished recordings only). They need no purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
