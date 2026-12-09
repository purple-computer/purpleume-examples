# Highlights from a recorded call, cut into clips

A Python program joins a room as a participant called `highlights` that publishes nothing, and records each microphone to a WAV file of its own, all on the same timeline. When the host stops it, or the room is over, it leaves, transcribes every track with times through the OpenAI-style `POST /audio/transcriptions`, numbers the lines in the order they were said, asks `POST /chat/completions` which lines are the highlights, and cuts a clip around each one from the mix of all tracks. People still in the room get the list as a message. The same works for a recording you already have: `python highlights.py --file call.webm`. The recipe is `Recorder` in [`highlights.py`](highlights.py) and `find_highlights()` in [`clips.py`](clips.py).

**Status:** This example has not yet been tested on Railway or Render, and not with a real speech-to-text or chat API: the checks used a stand-in server that answers like `/audio/transcriptions` (with segments) and `/chat/completions`, so how well a real model picks highlights is not checked. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の文字起こし・チャットの API での動作をまだ確かめていません（確認には `/audio/transcriptions`（segments 付き）と `/chat/completions` と同じ形で答える代わりのサーバーを使ったので、本物のモデルがどれだけよい見どころを選ぶかは確かめていません）。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The recorder adds one participant to the room while it records: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 recorder-hours a month in 720p rooms during the beta. Speech to text and the language model are billed by their provider. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`highlights.py`](highlights.py) | `Recorder.on_event()` and `record()` write each microphone with `TrackWriter`, which keeps the tracks on one timeline; `run()` joins, records and processes; `tell_the_room()` sends the list with the REST API; `run_file()` takes a recording you have |
| [`clips.py`](clips.py) | `find_highlights()`: transcription of each track in pieces, the numbered transcript, the model's picks (`parse_picks()`), the mix and the clips |
| [`ai.py`](ai.py) | `POST /audio/transcriptions` with `verbose_json` and segment times, and `POST /chat/completions` with `response_format: json_object` |
| [`server.py`](server.py) | `POST /api/recordings`, `POST /api/recordings/stop`, `GET /api/recordings`, the downloads, `GET /healthz` |
| [`test_highlights.py`](test_highlights.py) | Tests with a made-up AI server and REST API, and fake tracks |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions` that returns segments with times (`verbose_json`, as OpenAI's `whisper-1` does) and `/chat/completions`. Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/highlights-from-recording
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. `OPENAI_BASE_URL` and the two models are set for OpenAI; change them for another server. Start the server:

   ```sh
   python server.py
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both. Start recording its room:

   ```sh
   curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/recordings
   ```

   The recorder shows up in the participant list as `Recorder`, and the log shows `recording <identity>` for each microphone. Talk for a while in both tabs.

5. Stop it with `POST /api/recordings/stop` and the same body. A few seconds to a few minutes later the tabs receive a `message` on the topic `highlights` with the clips' titles and times. `GET /api/recordings` lists the recordings with their status (`recording`, `processing`, `done`, `failed`), and `GET /api/recordings/<recording>/highlights.json`, `.../transcript.txt` and `.../clips/<clip>.wav` return the files, with the same `Authorization` header. They are in `highlights/<room>-<time>/`, next to one WAV per speaker and `manifest.json`.

If nobody stops it, the recorder leaves 30 seconds after the last person. For a recording you have, any audio or video file FFmpeg reads, without a purpleUMe key:

```sh
python highlights.py --file call.webm
```

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required for rooms | API key secret; signs the recorder's token and sends the list |
| `HOST_PASSCODE` | required | 12 or more characters; the Bearer token of every `/api` route |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The AI server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | required | A speech-to-text model that returns segments, and the model that picks the highlights |
| `HIGHLIGHTS_JSON_MODE` | `true` | Sends `response_format: {"type": "json_object"}`; set `false` for a server that refuses it |
| `HIGHLIGHTS_LANGUAGE` | empty | The language spoken (`en`, `ja`, ...); empty: the server detects it |
| `HIGHLIGHTS_COUNT` | `3` | Clips per recording, 1 to 20 |
| `CLIP_BEFORE`, `CLIP_AFTER` | `5`, `5` | Seconds of a clip before and after the line |
| `HIGHLIGHTS_DIR` | `highlights` | Where recordings and clips go (`/data/highlights` in the image) |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `MAX_ROOMS` | `10` | Rooms recorded at the same time |
| `PORT` | `8080` | The port of the server |

## How it works

1. **Token.** The recorder's token is signed on the server with `AccessToken(secret).mint(...)`, identity `highlights`, and the grants written out: `Grants(publish=False, subscribe=True, sources=[], message=False)`. It only receives. It joins with `rtc.connect(token, subscribe="audio", on_event=..., get_token=...)`.
2. **One file per speaker.** Each `TrackSubscribed` event for a microphone starts `Recorder.record()`, which reads the track with `track.stream(16000)` and writes 16-bit mono PCM to `NN-<identity>.wav`. A speaker who leaves and comes back goes on in the same file.
3. **One timeline.** Every file starts when the recorder joined. `TrackWriter.write()` puts each chunk where it belongs by the clock and fills the time nothing arrived (before the first word, while muted) with silence, so second 42 is the same moment in every file.
4. **Times of the lines.** After leaving, each file goes to `/audio/transcriptions` in pieces of up to 10 minutes (about 19 MB of WAV), with `response_format: verbose_json` and `timestamp_granularities[]: segment`. Quiet pieces are not sent. The segments' times plus the piece's start are times on the recording's timeline.
5. **The picks.** The lines of all speakers, in order and numbered (`#12 [04:31] Alice: ...`), go to `/chat/completions`, which answers `{"highlights": [{"line", "title", "reason"}]}`. `parse_picks()` keeps only line numbers that exist, each once, up to `HIGHLIGHTS_COUNT`.
6. **The clips.** Each clip runs from `CLIP_BEFORE` seconds before its line to `CLIP_AFTER` seconds after it, and is the sum of all tracks (kept within 16 bits), so the answer to a question is in it too. `highlights.json` lists the clips with their times, speaker and line.
7. **The list.** The recorder has left the room by then, so the list goes out with the REST API, `AsyncClient(...).rooms.send_message(room, payload, topic="highlights")`, cut to the 4,096 bytes of a message. A room that has ended answers not found, and nobody is told.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `highlights-from-recording`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and add a volume at `/data`: the recordings are large.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `highlights-from-recording/render.yaml`. It asks for the same values. Add a disk at `/data`.

Run one instance: the recorders live in the server's process.

## Before you go live

- **Say that the call is recorded.** The recorder is in the participant list as `Recorder`. Tell people before it starts, and let the host stop it. The recorded speech goes to the AI server you configured.
- **A person reviews the clips.** A model can pick a moment out of context. Let the host keep or drop clips before anything is shared.
- **Storage.** A speaker's track is about 115 MB an hour. Move recordings and clips to your object storage, and delete the track files when the clips are done if you do not need them. To keep clips small, encode them (for example to AAC or Opus with FFmpeg) before you share them.
- **Video.** This sample records audio only. For video clips, record the video tracks too (a Go or Python participant can receive them) and cut them on the same timeline with FFmpeg.
- **Sign-in.** `HOST_PASSCODE` stands in for your sign-in. Let only the host start and stop recording, and only the people who attended download.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or the API's answer | Add the variable to `.env` or the service's variables and restart |
| `401 Send Authorization: Bearer <HOST_PASSCODE>` | Send the `HOST_PASSCODE` of the server |
| `/audio/transcriptions: 400 ...timestamp_granularities...` | The server does not take that field; use a server that returns `segments` in `verbose_json` |
| Every clip starts at the same place | The server answered without segments: each piece became one line. Use a model that returns segments |
| `/chat/completions: 400 ...response_format...` | The server refuses JSON mode: set `HIGHLIGHTS_JSON_MODE=false` |
| `the model did not answer with JSON` | Use a model that follows instructions for JSON, or turn `HIGHLIGHTS_JSON_MODE` on |
| The status is `done` with no clips | Nothing was said, or the model picked no line that exists |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the settings, the recorder's grants, a track written on the timeline (silence before the first word and while muted), one file per speaker across a rejoin, the checking of the model's picks, the mix within 16 bits, two tracks through a made-up AI server to the transcript, `highlights.json` and the clips, a long track in pieces with a quiet piece skipped, the list cut to one message and sent with the REST API (and a room that has ended), a recording you have (`--file`), the passcode and the HTTP answers. No request goes to purpleUMe or an AI server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
