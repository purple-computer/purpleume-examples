# A remote podcast studio with one audio file per speaker, in Go

A host opens a show in the browser and sends guests an invite link. Everyone talks over a purpleUMe room limited to audio, with a level meter per speaker. When the host presses **Record**, a Go program joins the same room as a participant called `recorder`, receives every microphone, and writes each speaker to an Ogg Opus file of their own, so the editor gets separate tracks instead of one mix. Everyone sees a red **Recording** badge while it runs. The files and a `manifest.json` with each file's offset stay on your server; purpleUMe does not record rooms, it delivers the audio to this program as it delivers it to everyone else.

The call and the recorder are billed as audio participant minutes; the recorder counts as one participant while it is in the room. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`server.go`](server.go) | The HTTP side: the page, `POST /api/token` (host passcode or invite link), `POST /api/record` (start, stop), the list and download of recordings |
| [`recorder.go`](recorder.go) | Joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc), writes a file per speaker, sends the recording state as a message, leaves when the room is empty |
| [`ogg.go`](ogg.go) | Writes Ogg Opus without encoding anything again, and fills pauses with silence so each file keeps the call's timeline |
| [`index.html`](index.html) | The studio page: host and guest forms, level meters, **Record**, the invite link and the downloads |
| [`main.go`](main.go) | Settings, and stopping every recording cleanly on Ctrl+C or `SIGTERM` |
| [`ogg_test.go`](ogg_test.go), [`server_test.go`](server_test.go) | Tests, and a check of your recordings that needs no ffmpeg |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the Railway and Render settings |

## Run it

You need Go 1.26 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/podcast-recorder
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   go run .
   ```

4. Open http://localhost:8080, type a show name, your name and the passcode, and click **Open the studio**. Allow the microphone.
5. Copy the invite link and open it in another browser (or send it to a guest). Type a name and click **Join the show**. Each page lists both speakers with a moving level meter.
6. On the host's page click **Record**. The guest's page shows the red **Recording** badge, and the terminal logs a file for each speaker. Talk for a while, then click **Stop recording**: the host's page lists one file per speaker, with its length and when it started. Click one to download it.

The files are in `recordings/<show>/<start time>/`. Open them with VLC, mpv, Audacity or `ffplay`. To check them without a player:

```sh
RECORDINGS=recordings go test -run TestRecordings -v
```

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | The API key secret |
| `HOST_PASSCODE` | required | At least 12 characters; whoever has it can host |
| `RECORDINGS_DIR` | `recordings` | Where the files go |
| `IDLE` | `30s` | The recorder leaves after nobody else has been in the room for this long |
| `PORT` | `8080` | |

### On Railway or Render

Railway: create a service from your copy of this repository with the root directory `podcast-recorder`; [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Render: **New > Blueprint** with the path `podcast-recorder/render.yaml`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables. Run one instance: a recording is kept by the instance that made it, on the container's own disk, which a redeploy empties. Download the files, or upload them to object storage (below), before you deploy again.

## How it works

1. **Who may join.** `POST /api/token` mints a token for the host when the passcode matches, and for a guest when the invite code matches the room. The invite code is an HMAC of the room name with the API key secret, so only this server can make one and it opens that room only. The link carries it in the fragment (`#room=...&invite=...`), which browsers do not send to servers or put in logs.
2. **Speakers' tokens.** Microphone only (`sources: ["microphone"]`), in a room limited to audio (`maxResolution: "audio"`), with an identity made of the name and four random hex digits, so two guests called Sam get two files.
3. **The recorder.** On **Record**, `recorder.go` mints its own token: it may receive and send messages, and publish nothing. It joins with `Subscribe: rtc.SubscribeAudio` and `Messages: true`. Every microphone is reported with a `TrackSubscribed` event, also those of speakers who were there first, and each gets a goroutine that reads it with `ReadSample` until `io.EOF`.
4. **Files.** One file per speaker per join, named `<offset in ms>-<identity>.ogg`, for example `0001807-gus-5593.ogg`. The offset is from the moment the recording started, and `manifest.json` lists every file with its identity, name, offset and length; it is rewritten whenever a file starts or ends. The Opus packets are written as they arrive, so the program needs little CPU and the quality is what the speaker sent.
5. **Pauses.** When the next packet's timestamp jumps (the speaker muted, packets were lost), `ogg.go` writes 20 ms Opus silence frames for the gap. A file therefore lasts from the speaker's first packet to the end, and a moment that is 3 minutes into the file is 3 minutes after the file's offset. A speaker who drops and rejoins gets a new file with a later offset.
6. **The badge.** The recorder sends `{"recording":true}` on the topic `recording` when it joins and `{"recording":false}` before it leaves. Someone who joins during a recording gets the message addressed to them; messages are not stored, so it is sent again every second, for up to 15 seconds, until `Recipients` says it reached them. The page believes the message only when it comes from the identity `recorder`.
7. **Stopping.** **Stop recording**, Ctrl+C, or `IDLE` without anyone else in the room: the recorder sends the badge off, leaves, which ends every track, and waits until each file is closed with its last page.

## Before you go live

- **Consent.** Tell guests that they will be recorded before they join, and get their consent where the law requires it. The badge shows when the recorder is running, and the recorder appears in the list of participants.
- **Your sign-in.** The passcode stands in for your host accounts, and the invite link for your guest list. Check the host's session in `server.go`, and give each invite an expiry (put it in the HMAC) if links get passed around.
- **Storage.** Upload each recording directory to object storage when it is stopped (after `rec.stop()` in `server.go`), give the host signed download links, and delete the local copy. The files are personal data: decide who can download them and how long you keep them.
- **One instance.** A recording lives in the process that started it. For several hosts at once, run one recorder per show, or keep the map of running recordings in a shared store and send each start to the instance that holds the room.
- **Billing.** The recorder is a participant: it counts towards the room's limits, and while it stays the room stays open. `IDLE` makes it leave an empty room.
- **Alignment.** The offsets come from the recorder's clock when each speaker's first packet arrived, which is within a few tens of milliseconds of when it was spoken. Line the files up in your editor by their offsets, then nudge by ear if needed.
- **Secret.** Keep `.env` on the server. The API key secret never reaches a page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `PURPLEUME_API_SECRET is not set` in the log | Create `.env` with the secret in the directory you run the program from |
| `HOST_PASSCODE is not set to at least 12 characters` | Choose a longer passcode in `.env` and restart |
| `Could not open the studio: wrong passcode or invite link` | The passcode is wrong, or the guest's link was cut short; copy it again |
| `Record: the recorder could not join: ...` | The message has the reason: `unauthorized` (secret), `room_resolution_mismatch` (a speaker joined with a token from another app), or a network error |
| No badge on a guest's page | The guest's messages connection did not open within 15 seconds; the files are written anyway |
| A file shorter than the others | That speaker joined later, or dropped and rejoined: see the offsets in `manifest.json` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests: the Ogg pages, their checksums, granule positions and end-of-stream flag, silence for a pause of one second, a late packet left out and the 32-bit timestamp wrapping round; the host's token and invite, a guest's token for that room only, refusals without a passcode or with a made-up invite, unsafe room names refused, start and stop of a recording for the host only, recordings listed and served to the host only and no path outside them, and `/healthz` without any settings. No request goes to purpleUMe.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
