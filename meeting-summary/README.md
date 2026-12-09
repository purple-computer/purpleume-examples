# Meeting minutes with an LLM, from a Python note-taker

A Python program joins a meeting as a participant called `notes` that publishes nothing. It receives every microphone as its own track, cuts each one into utterances, and sends each utterance to the OpenAI-style `POST /audio/transcriptions` while the meeting goes on, so every line of the transcript has its speaker and time. The lines also go back into the room as captions. When the host stops it, or the meeting is over, it asks `POST /chat/completions` for the minutes (summary, decisions, action items, open questions, each with the time of its line), writes `transcript.txt` and `minutes.md`, and sends the minutes to whoever is still in the room. The recipe is `NoteTaker.finish()` and `write_minutes()` in [`notetaker.py`](notetaker.py).

**Status:** This example has not yet been tested on Railway or Render, and not with a real speech-to-text or chat API: the checks used a stand-in server that answers like `/audio/transcriptions` and `/chat/completions`, so the quality of real minutes is not checked. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の文字起こし・チャットの API での動作をまだ確かめていません（確認には `/audio/transcriptions` と `/chat/completions` と同じ形で答える代わりのサーバーを使ったので、本物の議事録の出来は確かめていません）。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The note-taker adds one participant to the room while it listens: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 note-taker-hours a month in 720p rooms during the beta. Speech to text and the language model are billed by their provider. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`notetaker.py`](notetaker.py) | `run()` joins with `purpleume.rtc` and listens to each microphone; `Utterances` cuts the sound; `NoteTaker._line()` transcribes and sends the caption; `finish()` writes the files and sends the minutes; `write_minutes()` handles long meetings in parts |
| [`ai.py`](ai.py) | `POST /audio/transcriptions` with a WAV file of one utterance, and `POST /chat/completions` |
| [`server.py`](server.py) | `POST /api/notes`, `POST /api/notes/stop`, `GET /api/notes`, the downloads, `GET /healthz` |
| [`test_notetaker.py`](test_notetaker.py) | Tests with a made-up AI server and a fake room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions` and `/chat/completions` (OpenAI, or a server of your own). Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/meeting-summary
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. `OPENAI_BASE_URL` and the two models are set for OpenAI; change them for another server. Start the server:

   ```sh
   python server.py
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both. Then send the note-taker into its room:

   ```sh
   curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/notes
   ```

   The note-taker shows up in the quickstart's participant list. Talk for a while in both tabs; each line arrives in the tabs as a `message` on the topic `transcript`.

5. Stop it:

   ```sh
   curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/notes/stop
   ```

   A few seconds to a minute later, the tabs receive the minutes on the topic `minutes`. `GET /api/notes` lists the meetings with their status (`listening`, `writing`, `done`, `empty`, `failed`), and `GET /api/notes/<meeting>/minutes.md` and `.../transcript.txt` return the files, with the same `Authorization` header. They are in `notes/<room>-<time>/`.

If nobody stops it, the note-taker leaves 30 seconds after the last person and writes the minutes then. For one room without the server, run `python notetaker.py <room>`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the note-taker's token on this server |
| `HOST_PASSCODE` | required | 12 or more characters; the Bearer token of every `/api` route |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The AI server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | required | The speech-to-text model and the model that writes the minutes |
| `NOTES_LANGUAGE` | empty | The language spoken (`en`, `ja`, ...); empty: the server detects it |
| `NOTES_PROMPT` | built in | Your own instructions for the minutes |
| `NOTES_DIR` | `notes` | Where the files go (`/data/notes` in the image) |
| `NOTES_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `MAX_ROOMS` | `10` | Rooms with a note-taker at the same time |
| `PORT` | `8080` | The port of the server |

## How it works

1. **Token.** The note-taker's token is signed on the server with `AccessToken(secret).mint(...)`, identity `notes`, name `Notes`, and the grants written out: `Grants(publish=False, subscribe=True, message=True)`. It joins with `rtc.connect(token, subscribe="audio", messages=True, on_event=..., get_token=...)`.
2. **One track per speaker.** Each `TrackSubscribed` event for a microphone starts `NoteTaker.listen()`, which reads the track with `track.stream(16000)`. Speakers are named by their participant name (their identity when they have none), so nobody's name is guessed from a mixed stream.
3. **Utterances.** `Utterances` starts an utterance after 60 ms of sound louder than `NOTES_VAD_LEVEL` and ends it after 0.8 seconds of quiet, or at 30 seconds. Each one goes to `/audio/transcriptions` in a task of its own, and becomes a line with the time it began, counted from when the note-taker joined.
4. **Captions.** Each line also goes into the room with `rtc.send_transcript(..., final=True, speaker=identity)`. Right after joining, the message connection can still answer `not_connected`; `send_again()` tries again for a few seconds.
5. **Minutes.** On stop, after 30 seconds alone, or when the room ends, `finish()` waits for the last utterances, writes `transcript.txt` (`[mm:ss] Name: text`, in the order things were said) and sends it to `/chat/completions` with `NOTES_PROMPT`. A transcript longer than 24,000 characters goes in parts: notes of each part first, then the minutes from those notes, so the prompt fits the model. `meeting.json` keeps the status.
6. **Into the room.** If people are still there, the minutes go to them on the topic `minutes` as `{"meeting": "...", "minutes": "..."}`, cut to fit the 4,096 bytes of a message. The full text is in `minutes.md`.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `meeting-summary`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and add a volume at `/data` to keep the files across deploys.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `meeting-summary/render.yaml`. It asks for the same values. Add a disk at `/data` to keep the files.

Run one instance: the note-takers live in the server's process.

## Before you go live

- **Tell people a note-taker listens.** It is listed like any participant, with the name `Notes`. Say in the call that the meeting is transcribed, and let the host remove it. What people say goes to the AI server you configured.
- **Sign-in.** `HOST_PASSCODE` stands in for your sign-in. In your application, let only the meeting's host start and stop the note-taker, and only the people who attended read the minutes.
- **Check the minutes.** A model can put a remark under the wrong name or add an action item nobody agreed to. The prompt asks for the time of each decision and action item, so readers can check it against `transcript.txt`; let the host correct the minutes before they go out.
- **Keep files somewhere durable.** `NOTES_DIR` is a folder on the server. Move the files to your storage or database, and decide how long transcripts are kept.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or the API's answer | Add the variable to `.env` or the service's variables and restart |
| `401 Send Authorization: Bearer <HOST_PASSCODE>` | Send the `HOST_PASSCODE` of the server |
| `no text for ...: /audio/transcriptions: 401 ...` | Check `OPENAI_API_KEY` |
| `no notes for ...: /chat/completions: 404 ...` | Check `OPENAI_CHAT_MODEL`: it is the provider's name of the model |
| The meeting's status is `empty` | Nothing was heard: speak louder, lower `NOTES_VAD_LEVEL`, or check that people publish a microphone |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `PermissionError` on `notes/...` | Point `NOTES_DIR` at a folder the process can write |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the settings, the note-taker's grants, the order and times of the transcript, the cutting into utterances and into parts, the request for the minutes, a long meeting in parts, an error of the AI server, two utterances of a fake track through a made-up AI server to `transcript.txt`, `minutes.md`, the captions and the `minutes` message (with a first message refused as `not_connected`), a meeting where nobody spoke, the passcode and the HTTP answers (with a path outside `NOTES_DIR`). No request goes to purpleUMe or an AI server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
