# Voice survey: an agent asks the questions and saves typed answers

Instead of a form, a respondent answers a survey by talking (or typing). For each respondent the server starts a Python participant, `survey-agent`, that joins the room with [`purpleume.rtc`](https://pypi.org/project/purpleume/), asks the questions of [`survey.json`](survey.json) one by one, and turns each reply into a typed value: a rating from 1 to 5, one of a few choices, yes or no, a number, or free text. The page shows the value it read with **Correct** and **Change**. A reply that does not fit is asked once more with a hint, then skipped. Each answer is written to SQLite as soon as it is kept, so a respondent who leaves halfway leaves a partial response.

**Each response is two participants in an audio-only room: $0.03 an hour, or about $0.0025 for a five-minute survey.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 survey-hours a month during the beta. In voice mode, the speech and language models are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The participant: waits for the respondent, asks each question as a caption (and with its voice in voice mode), takes a typed or spoken reply, sends the value back for **Correct** or **Change**, saves it; marks the response partial when the respondent leaves first |
| [`survey.py`](survey.py) | The questions and their types, `parse_answer` (the rules that read numbers, number words, yes and no, the choices), `Extractor` for replies the rules cannot read, and `Store` (SQLite) |
| [`speech.py`](speech.py) | Voice mode: `/audio/transcriptions` and `/audio/speech` of any OpenAI-style server, and `Utterances`, which cuts the respondent's audio where they stop talking |
| [`server.py`](server.py) | Serves the page, `POST /api/start` (room, respondent token, seat, starts the agent), `POST /api/token` (a fresh token for the seat), `GET /results.csv` with a passcode, `GET /healthz` |
| [`results.py`](results.py) | The results as CSV, one row per response and one column per question |
| [`survey.json`](survey.json) | The example survey: five questions, one of each type |
| [`public/app.js`](public/app.js) | Joins with `@purpleume/rtc`, plays the agent's voice, shows the captions and the values read, sends typed replies, **Correct** and **Change** to the agent only |
| [`test_survey.py`](test_survey.py) | Tests of the rules, the language model and the speech server against fakes, the store and the CSV, the questioning with a fake room, the tokens, the seats and the HTTP answers |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/voice-survey
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 and click **Start the survey**. The questions appear as captions (`SURVEY_MODE=typed`, the default). Type `four`, `mostly chat`, `yes`, `about twelve`, and a sentence. Each value read comes back with **Correct** and **Change**; without a click it is kept after 4 seconds.
5. Set `RESULTS_PASSCODE` in `.env`, restart, and open http://localhost:3000/results.csv (any user name, the passcode as the password), or run `python results.py`.

### Answer out loud

Set `SURVEY_MODE=voice` with `OPENAI_BASE_URL` (up to and including the version, for example `http://127.0.0.1:8000/v1`), `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` and, if the server needs one, `OPENAI_API_KEY`. These are the same variables as the [python-voice-agent](../python-voice-agent/) example; any server with the OpenAI-style `/audio/transcriptions` and `/audio/speech` works, a local one included. The page then publishes the microphone, and the agent speaks each question as well as showing it. Typing still works.

With `OPENAI_CHAT_MODEL` as well, a reply the rules cannot read (such as "a baker's dozen") goes to `/chat/completions`, which must answer `{"value": ...}` or `{"value": "unclear"}`. Its value goes through the same rules again, so a model cannot store a rating of 9.

### Your own questions

Edit [`survey.json`](survey.json), or point `SURVEY_FILE` at another file. Each question has an `id`, a `type` (`rating`, `choice`, `yesno`, `number`, `text`) and a `text`; a choice needs `choices`, and a rating or number can have `min` and `max`. Keep the `id` of a question that has answers: the results are keyed by it.

### On Railway or Render

- **Railway.** Create a service from this repository with the root directory `voice-survey`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `RESULTS_PASSCODE` and `TRUST_PROXY=1` in the service's variables, add a volume on `/data` for `answers.sqlite3`, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `voice-survey/render.yaml`. It asks for the secret, generates the passcode and mounts a disk on `/data` (disks need a paid instance type).

Run one instance: the agents and the SQLite file live in the process.

## How it works

1. **Start.** `POST /api/start` picks a response id, the room `survey-<id>` and an identity for the respondent, records the response as started, and starts `agent.run` for that room on the server's event loop (at most `MAX_AGENTS` at once; past that it answers 503). It returns a token and a seat.
2. **Tokens.** The respondent's token has `publish`, `subscribe`, `sources: ['microphone']`, `message: true` and `max_resolution: "audio"`: no camera, and an audio-only room. The seat is the room and identity with an expiry, signed with a key of the process; the page passes `POST /api/token` with it as `getToken`, so a reconnect gets a fresh token for the same identity. The agent's own token is `Grants(publish=<voice mode>, subscribe=True, sources=["microphone"] or [], message=True)`.
3. **Ready.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True, on_event=..., on_message=..., get_token=...)` and, in voice mode, publishes an `rtc.AudioSource(24000)`. Messages open a few seconds after joining on both sides, and what is sent before that is lost. The page therefore repeats `survey.ready` to the agent until the agent's first message arrives, and the agent begins on the first `survey.ready`.
4. **A question.** The agent sends `survey.question` (number, type, choices) and the question text with `rtc.send_transcript`, which the page shows as the caption. In voice mode it also pushes the speech of `/audio/speech` into the `AudioSource`.
5. **The reply.** A typed reply arrives as a message on `survey.reply`, from the respondent's identity only. A spoken one: each `TrackSubscribed` of the respondent's audio starts a task that reads `track.stream(24000)` and feeds `Utterances`, which returns the sound once the respondent stops for 0.8 seconds. Sound is ignored while the agent speaks, so it does not answer itself through the respondent's speakers. The utterance goes to `/audio/transcriptions`, and the audio is discarded.
6. **The value.** `parse_answer` reads the reply by rules; only what it cannot read goes to the language model, when one is set. A value goes to the page on `survey.answer`; **Correct**, or 4 seconds without **Change**, saves it with the reply text and how it was read (`rules`, `model`). **Change** asks the question again. No value: the question is asked once more with a hint ("Please answer yes or no."), then saved as skipped.
7. **The end.** After the last question the agent says the outro, marks the response complete and sends `survey.done`. If the respondent's `ParticipantLeft` comes first, the agent stops and marks the response partial; the answers so far stay. A respondent who never comes within a minute leaves the response absent.

## Before you go live

- **Tell people.** Say on the page that a program asks the questions, that in voice mode what they say is sent to your speech server for transcription, and whether audio is kept. This example keeps only the text of each reply and the value.
- **Your database.** `Store` is SQLite in one file, which suits one instance. With more instances, write the responses and answers to your database instead; the two tables in `survey.py` show the shape.
- **Who may answer.** Anyone who opens the page can start a response; the rate limit is 30 requests a minute per address. For a survey of known people, send each a link with a code and check it in `/api/start`.
- **Scale.** Each agent decodes one audio track in voice mode. Measure how many surveys one process carries on your machine, and set `MAX_AGENTS` below that.
- **Results.** `GET /results.csv` is behind `RESULTS_PASSCODE` and turned off without it. A cell that would start a spreadsheet formula is written with a leading `'`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` in the console | Add it to `.env` or to the service's variables and restart |
| `PURPLEUME_API_SECRET is not a complete API key secret` | Copy the whole secret, `pum_sk_` included |
| `SURVEY_MODE=voice needs ...` in the console | Set the variables it lists, or use `SURVEY_MODE=typed` |
| No caption appears | Wait a few seconds after **Start the survey**: the agent begins when messages have opened on both sides |
| `all survey agents are busy` | `MAX_AGENTS` surveys are running; raise it, or wait for one to end |
| Spoken answers are not heard | The microphone is quieter than `SURVEY_VAD_LEVEL`; lower it. Or the page is muted |
| The agent asks every spoken question twice | The transcription is empty or wrong: check `OPENAI_STT_MODEL` and `SURVEY_LANGUAGE` |
| `results.csv` answers 404 | Set `RESULTS_PASSCODE` and restart |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the rules for every question type, the language model against a fake server (a value, a value out of range, `unclear`, no JSON), the speech server against a fake (the WAV upload, the speech resampled to 24 kHz), cutting utterances, the store and the CSV (a partial response, a skipped answer, a formula cell), the questioning with a fake room (a clear reply, a re-ask and a skip, **Change**, a value from the model, a spoken reply, waiting for the page), the settings, the agent's and the respondent's grants, the seats, and the HTTP answers of a real server on a free port. No request goes to purpleUMe.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
