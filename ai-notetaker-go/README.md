# AI notetaker participant, in Go

A Go program joins a meeting as a participant called `notetaker` that receives audio only, and records each speaker's microphone to an Ogg Opus file of its own. When it leaves, it sends every file to a speech-to-text API, merges the lines in the order they were said, asks a language model for notes (summary, decisions, action items, open questions), and sends the notes into the room as a message. The transcript, the notes and the recordings stay on your server. A host starts and stops it from a small page; any server with the OpenAI-style API works.

**The notetaker adds one participant to the room while it listens: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 notetaker-hours a month in 720p rooms during the beta. Speech-to-text and the language model are billed by their provider. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`recorder.go`](recorder.go) | `onEvent()` keeps the microphones and reads each with `ReadSample`; `join()` checks that somebody is in the room, mints the token and connects with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc); `run()` leaves on Stop, in an empty room or when the room ends, then writes the notes; `announce()` sends the `notetaker` message |
| [`notes.go`](notes.go) | `writeNotes()`: speech-to-text per speaker, the merged transcript, the notes from the chat model, and `sendNotes()` into the room |
| [`speaker.go`](speaker.go), [`ogg.go`](ogg.go) | One Ogg Opus file per speaker on the shared timeline, written in pure Go without decoding |
| [`main.go`](main.go), [`index.html`](index.html) | The settings, the host page and the API: `POST /api/recordings`, `POST /api/recordings/stop`, `GET /api/recordings`, the downloads, `GET /healthz` |
| [`notes_test.go`](notes_test.go), [`recording_test.go`](recording_test.go) | Tests with a stand-in for the AI server: the transcript, the notes, the messages, the Ogg pages, the token, the passcode and the routes |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The image (a static binary on distroless) and the settings for Railway and Render |

## Run it

You need Go 1.26 or later, a purpleUMe account, and an API key of a server with the OpenAI-style `/audio/transcriptions` and `/chat/completions` (OpenAI, or a server of your own). Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-notetaker-go
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters, and `OPENAI_API_KEY`. `OPENAI_BASE_URL` and the two models are set for OpenAI; change them for another server. Start the notetaker:

   ```sh
   go run .
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both.
5. Open http://localhost:8080, type the passcode, keep the room `quickstart` and click **Start the notetaker**. The notetaker shows up in the quickstart's participant list and logs a file per speaker. Talk for a while in both tabs.
6. Click **Stop**. The notetaker leaves; a few seconds to a minute later the meeting shows `notes.md` and `transcript.txt` to download, and the pages still in the room get the notes as a message on the topic `notes`. The files are in `recordings/<room>-<time>/`, with one `.ogg` per speaker and `manifest.json`.

From a script, with the same passcode:

```sh
curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/recordings
curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/recordings/stop
```

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the notetaker's token on this server |
| `HOST_PASSCODE` | required | 12 or more characters; needed for every API call and download |
| `OPENAI_BASE_URL` | required | The AI server, for example `https://api.openai.com/v1` |
| `OPENAI_API_KEY` | empty | Its key; empty for a server that needs none |
| `OPENAI_STT_MODEL` | required | The speech-to-text model, for example `whisper-1` |
| `OPENAI_CHAT_MODEL` | required | The model that writes the notes, for example `gpt-4o-mini` |
| `NOTES_LANGUAGE` | empty | The language spoken (`en`, `ja`, ...); empty: the server detects it |
| `NOTES_PROMPT` | built in | Your own instructions for the notes |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens: `audio` for audio-only meetings |
| `RECORD_DIR` | `recordings` | Where the recordings and notes go (`/data/recordings` in the image) |
| `IDLE` | `30s` | Leave after nobody else has been in the room for this long |
| `PORT` | `8080` | Port of the page and the API |

## How it works

1. **Starting.** `POST /api/recordings` with a room lists the room's participants with `client.Participants.ListAll`. If nobody is in it (a room that is not open answers `not_found`), it answers 409: the notetaker never opens a room by itself. One notetaker runs per room at a time.
2. **Token.** The program mints the notetaker's token with `purpleume.NewTokenMinter(secret).Mint`. The grants are written out: it may receive, but not publish or send messages from the room connection. It joins with `rtc.Connect(..., &rtc.Options{Subscribe: rtc.SubscribeAudio})`, so video never reaches it. `GetToken` mints a new token when the SDK reconnects after the first one has expired.
3. **Recording.** Every microphone is reported with a `TrackSubscribed` event, also those of people who were there first. A goroutine reads each with `ReadSample` and puts the Opus packets into `<identity>.ogg` as they are. Every file starts at the start of the meeting, with silence where that person said nothing, so the times in all files line up. A person who leaves and comes back goes on in the same file.
4. **Messages from the server.** On start and stop, `client.Rooms.SendMessage` (`POST /v1/rooms/{room}/messages`) sends `{"listening":true}` or `false` on the topic `notetaker`, so pages can show that notes are being taken.
5. **Leaving.** Stop, 30 seconds of an empty room, or the end of the room leaves the room; the files are closed at the same length and `manifest.json` is written with `"notes": "writing"`.
6. **Transcript.** `writeNotes()` in [`notes.go`](notes.go) sends each speaker's file to `/audio/transcriptions` with `response_format=verbose_json`, which answers with segments and their times. Because every file starts at the start of the meeting, those times are times in the meeting: the segments of all speakers are sorted into `transcript.txt`, one line each, `[mm:ss] Name: text`.
7. **Notes.** The transcript goes to `/chat/completions` with the instructions of `NOTES_PROMPT` (or the built-in ones), and the answer is saved as `notes.md`. The manifest then says `done`, or `failed` with the reason.
8. **The notes in the room.** The notes are sent on the topic `notes` as `{"id","part","of","text"}`, cut into parts that fit the 4,096-byte limit of a message. Only pages connected at that moment get them; see [messages](https://purpleume.com/docs/messages/).
9. **Downloads.** `GET /api/recordings/{id}/{file}` serves only the files the notetaker writes, of meetings it has left: the `.ogg` files, `transcript.txt`, `notes.md` and `manifest.json`, the text as `text/plain` so a browser never runs it as a page. The page fetches them with the passcode in a header, never in an address.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-notetaker-go`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `OPENAI_API_KEY` and, if you use another server, `OPENAI_BASE_URL` and the models in the service's variables; add a volume at `/data`, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-notetaker-go/render.yaml`. It asks for the same values. Add a disk at `/data` on a paid instance type (see the comment in the file).

Run one instance: the recordings and notes are files on it. `/healthz` answers 200 as long as the web server is up, also while a setting is missing; the log and the page say which.

## Before you go live

- **Consent.** Tell the people in the meeting that a notetaker records and transcribes them, and that the audio goes to your AI provider, before it joins. The `notetaker` message and the participant list show it; get consent where the law requires it.
- **Where the audio goes.** Every speaker's voice and the whole transcript are sent to `OPENAI_BASE_URL`. Check what that provider keeps and for how long, or run a server of your own.
- **The files are personal data.** Voices, transcripts and notes are personal data, and the file names contain identities. Decide who can read them, how long you keep them and how people ask for deletion.
- **Notes are written by a model.** They can leave things out or get names wrong. Show them as a draft that people in the meeting can correct.
- **Who gets the notes in the room.** The message goes to everyone connected with messages. To send them to the host only, add `To` with the host's identity in `sendNotes()`, or leave the message out and show the notes in your app.
- **Long meetings.** OpenAI's `/audio/transcriptions` takes files up to 25 MB, about 3 hours of a typical voice in Ogg Opus. For longer meetings, cut each speaker's file into parts and add the start of each part to its segment times.
- **Your sign-in.** The passcode stands in for your hosts' accounts. In your app, check who is signed in and whether they host this room before `rc.start`, or start the notetaker from a `room.started` [webhook](https://purpleume.com/docs/webhooks/) for every meeting of a customer who turned it on.
- **Billing.** The notetaker counts towards the room's limit (10 on the Free plan) and its minutes cost like anyone else's. Set a spending limit in the dashboard, and one at your AI provider.
- **The secrets.** Keep `.env` on the server; the Docker image does not contain it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `set PURPLEUME_API_SECRET`, `set HOST_PASSCODE ...` or `set OPENAI_...` | Add it to `.env` or to the service's variables and restart |
| `wrong passcode` | Type the passcode again |
| `nobody is in the room` | Join the room first; check that the page uses the same room name and an API key of the same project |
| `failed: alice.ogg: /audio/transcriptions: 401 ...` | Check `OPENAI_API_KEY` |
| `failed: ... 400 ...` about the file format | The speech-to-text server does not read Ogg Opus; convert with `ffmpeg -i alice.ogg alice.wav` in `transcribe()`, or use a server that reads it |
| `failed: nothing was said` | Every microphone was muted or silent; the `.ogg` files are there |
| The transcript has every line at the speaker's first word | The server answered without segments; the program then places the whole text at the speaker's first word |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `limit_exceeded` | The room is full: the notetaker needs a place too |
| `could not send the notes` | The room had closed or everyone had left; the notes are still in `notes.md` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
go test ./...
```

runs the tests of the notes with a stand-in for the AI server (each speaker's Ogg file sent with `verbose_json`, the lines merged in the order they were said, `notes.md`, the message with the notes, a failing server kept in the manifest), the parts of a long message, the downloads as text, the Ogg Opus pages, a speaker's timeline, the file names and the manifest, the notetaker's grants, the settings, and the routes. They need neither an AI server nor a purpleUMe account.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
