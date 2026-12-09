# Recorded room tracks to MP4, with FFmpeg

A Go program joins a room as a participant called `recorder` and writes every camera and microphone it receives to a file of its own, as it arrives. When the recording stops, FFmpeg turns those files into MP4 (H.264 and AAC): one per person, each as long as the whole recording so they line up in an editor, and `grid.mp4` with everyone side by side and every voice mixed. A host starts and stops recordings and downloads the MP4 files from a small page. purpleUMe does not record rooms: it delivers the media to this program as it does to everyone else, and the files stay on your server.

**The recorder adds one participant to the room while it records: $0.072 an hour in a 720p room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 recorder-hours a month during the beta. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`record.go`](record.go) | `join()` checks that somebody is in the room, mints the token and connects with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc); `recordTrack()` writes each track from its first keyframe; `run()` leaves on Stop, in an empty room or when the room ends, then converts |
| [`convert.go`](convert.go) | The FFmpeg commands: `personArgs()` places each of a person's track files at the moment it started; `gridArgs()` lays the people out with `xstack` and mixes them with `amix` |
| [`mkv.go`](mkv.go) | Writes Matroska (`.mkv`) without encoding anything again, in pure Go |
| [`main.go`](main.go), [`index.html`](index.html) | The settings, the host page and the API: `POST /api/recordings`, `POST /api/recordings/stop`, `GET /api/recordings`, the downloads, `GET /healthz`; and `go run . convert <folder>` |
| [`recording_test.go`](recording_test.go), [`mkv_test.go`](mkv_test.go) | Tests of the FFmpeg commands, the conversion (with a stand-in for FFmpeg), the token, the passcode and the routes |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image, with FFmpeg 7.1.6 from Debian 13, and the settings for Railway and Render |

## Run it

You need Go 1.26 or later, [FFmpeg](https://ffmpeg.org/download.html) with libx264, and a purpleUMe account. Use Linux or macOS; on Windows, run it in WSL. Somebody has to be in the room; the [quickstart](../quickstart/) publishes a camera and a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recording-to-mp4
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `HOST_PASSCODE` of at least 12 characters. Start the program:

   ```sh
   go run .
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both.
5. Open http://localhost:8080, type the passcode, keep the room `quickstart` and click **Start recording**. The recorder shows up in the quickstart's participant list and logs a file per track.
6. Click **Stop** after a while. The list shows `converting`, and a few seconds later a button per MP4 file: one per person and `grid.mp4`. The files are also in `recordings/<room>-<time>/`, next to `tracks/` (what was received) and `manifest.json`.

To convert a recording again, for example after you changed the layout in [`convert.go`](convert.go):

```sh
go run . convert recordings/quickstart-20261209-100000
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
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `RECORD_DIR` | `recordings` | Where the recordings go (`/data/recordings` in the image) |
| `FFMPEG` | `ffmpeg` | The FFmpeg program |
| `IDLE` | `30s` | Stop after nobody else has been in the room for this long |
| `PORT` | `8080` | Port of the page and the API |

## How it works

1. **Starting.** `POST /api/recordings` with a room lists the room's participants with `client.Participants.ListAll`. If nobody is in it, it answers 409: the recorder never opens a room by itself. One recording runs per room at a time.
2. **Token.** The program mints the recorder's token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages. `GetToken` mints a new token when the SDK reconnects after the first one has expired.
3. **Tracks.** Every track is reported with a `TrackSubscribed` event, also those of people who were there first. Cameras and microphones are kept, screen shares are unsubscribed. For a simulcast camera the recorder asks for the largest layer.
4. **Track files.** Each track goes to `tracks/<start in ms>-<identity>-<source>-<kind>.mkv`, written as it arrives: Opus, VP8 or H.264, whichever the publisher sends. Nothing is decoded during the call, so recording needs little CPU. Video starts with a keyframe; after lost packets, frames are left out until the next one, which the recorder asks for. Video that moderation conceals (`Publication.Concealed()`) is not written. Someone who turns the camera off and on, or leaves and comes back, gets a new file with a later start.
5. **The manifest.** `manifest.json` lists every track file with its identity, source, codec and start and end in milliseconds from the start of the recording, and the state of the conversion: `recording`, `converting`, `done` or `failed`.
6. **One MP4 per person.** When the recording stops, `personArgs()` builds one FFmpeg command per identity. It starts from a black picture and silence as long as the recording, and places each of the person's track files on top at the time it started (`setpts` and `overlay` for video, `adelay` and `amix` for sound). Each picture is scaled to fit 1280x720 and padded, since a publisher's size changes with their network. `aresample` fills the gaps of a muted microphone with silence. The result is H.264 and AAC with `+faststart`, so a browser can play it while it downloads.
7. **The grid.** With more than one person, `gridArgs()` scales the per-person files into cells of a grid with FFmpeg's `xstack` (two people side by side, up to four in two rows, and so on) and mixes every voice.
8. **Downloads.** An MP4 file appears under its name only when FFmpeg has finished it. `GET /api/recordings/{id}/{file}` serves only the MP4 files and the manifest; the track files stay on the server. The page fetches them with the passcode in a header, never in an address.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the program and runs it on Debian 13 slim as user 10001. FFmpeg is installed from a fixed day of the Debian archive (snapshot.debian.org), so every build gets version 7.1.6.

- **Railway.** Create a service from this repository with the root directory `recording-to-mp4`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables, add a volume at `/data`, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `recording-to-mp4/render.yaml`. It asks for the same values. Add a disk at `/data` (see the comment in the file).

Run one instance: the recordings are files on it. `/healthz` answers 200 as long as the web server is up, also while a setting is missing; the log and the page say which.

## Before you go live

- **Consent.** Tell the people in the room that they are recorded, and get their consent where the law requires it, before you start. They see the recorder in the list of participants.
- **CPU.** Encoding takes about as long as the recording on one CPU core for each person, and again for the grid. For long meetings, run the conversion on a separate worker: copy the folder there and run `go run . convert <folder>`.
- **Storage.** Without a disk or a volume, a redeploy deletes the recordings. For more than one instance, upload the MP4 files to object storage when `run()` has written the manifest, and serve downloads from there.
- **The files are personal data.** Faces and voices are personal data, and the file names contain identities. Decide who can download them, how long you keep them and how people ask for deletion.
- **Moderation.** Moderation samples frames every one to five seconds, so a file can hold a few seconds of video from just before a flag. While the account's moderation is paused ([the Free plan's monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), or a sign-up under review), nothing is analysed: with the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open` the video is recorded without any check, with `closed` the server holds it back and the file has a gap, which the MP4 shows as the last picture.
- **Your sign-in.** The passcode stands in for your hosts' accounts. In your app, check who is signed in and whether they host this room before `rc.start`.
- **When nobody stops it.** The recording ends 30 seconds after the room is empty (`IDLE`). To stop it from your backend, call `POST /api/recordings/stop` from a `room.finished` [webhook](https://purpleume.com/docs/webhooks/).
- **Billing.** The recorder counts towards the room's limit (10 on the Free plan) and its minutes cost like anyone else's. Set a spending limit in the dashboard.
- **FFmpeg's license.** Debian's FFmpeg includes libx264, which is licensed under the GPL (version 2 or later). If you distribute the image, check the license terms that apply to it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET` or `set HOST_PASSCODE to 12 or more characters` | Add it to `.env` or to the service's variables and restart |
| `ffmpeg was not found` | Install FFmpeg, or set `FFMPEG` to its path |
| `wrong passcode` | Type the passcode again |
| `nobody is in the room` | Join the room first; check that the page uses the same room name and an API key of the same project |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `limit_exceeded` | The room is full: the recorder needs a place too |
| `failed: ...: ffmpeg: exit status 1 Unknown encoder 'libx264'` | This FFmpeg was built without libx264; install one with it |
| `failed` after a restart in the middle of a recording | The manifest has no end time; set `"ended"` in it and run `go run . convert <folder>` |
| A person's MP4 is black | Their camera was off, or moderation concealed it; the sound is still there |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the FFmpeg commands (each track at its start, the length of the recording, the grid's layout), the conversion from a manifest with a stand-in for FFmpeg (the files appear only when complete, a failing FFmpeg marks the recording as failed), the grouping of tracks by person, the file names, which video frames are written, the recorder's grants, the settings, the routes (the passcode on every API route, only MP4 files and the manifest can be downloaded), and the Matroska writer. They need neither FFmpeg nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/), [moderation](https://purpleume.com/docs/moderation/).
