# AI screening interview with a summary for the recruiter

A candidate opens the interview page and an AI interviewer joins the room: it greets them by name, asks the questions of [`questions.json`](questions.json) one by one, and listens to each answer until the candidate pauses or presses **I have finished**. After the last answer, a language model writes a summary of what the candidate said, which the recruiter reads on a page of their own. The summary has no score and no recommendation: a person reads the answers and decides. The recipe is `Agent.interview()` in [`agent.py`](agent.py) and `Screener.summarize()` in [`screener.py`](screener.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against a real model or speech service: its tests and our call through purpleUMe used a made-up OpenAI-compatible server. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の言語モデル・音声認識・音声合成での動作をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each interview is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 interview-hours a month during the beta. The model and the speech requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The interviewer in the room: joins with `purpleume.rtc`, asks the questions, collects each answer (a pause, the candidate's **I have finished** message, or a time limit ends it), and saves the summary |
| [`screener.py`](screener.py) | Reads `questions.json`; asks `/chat/completions` for the summary and checks its form, so nothing beyond the summary, the notes per answer and follow-up questions is kept |
| [`questions.json`](questions.json) | The job and the questions: edit them for your role |
| [`speech.py`](speech.py) | Speech to text and text to speech over the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves both pages, checks the passcodes and the candidate's name, picks a room for each interview, signs the tokens and starts an interviewer there; `POST /api/summaries` for the recruiter; `GET /healthz` |
| [`public/app.js`](public/app.js) | The candidate's page: joins with `@purpleume/rtc`, publishes the microphone, shows the questions, the progress and what was heard, and sends **I have finished** |
| [`public/recruiter.js`](public/recruiter.js) | The recruiter's page (`/recruiter`): the summaries, each answer as said, and questions for the next round |
| [`test_agent.py`](test_agent.py) | Tests with a made-up model and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions`, `/audio/transcriptions` and `/audio/speech`: a hosted provider, or servers of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-interview-screener
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` for candidates and a different `RECRUITER_PASSCODE` (each at least 12 characters), the servers and the model names. Edit `questions.json` for your role. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and a name and click **Start the interview**. Answer each question and press **I have finished** (or pause for three seconds). Then open http://localhost:3000/recruiter and type the recruiter passcode to read the summary. Use headphones.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your invitation to candidates |
| `RECRUITER_PASSCODE` | required for `/recruiter` | At least 12 characters; stands in for your recruiters' sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The model server, its key and the model that writes the summary |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the model server and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_LANGUAGE` | empty | The language of the interview (`en`, `ja`, ...); the greeting and questions are in `agent.py` and `questions.json` |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `SUMMARY_DIR` | `./summaries` | Where the summaries are written, one JSON file per interview |
| `MAX_CONVERSATIONS` | `4` | Interviews at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `screen-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the interviewer into a room of your own application instead, run `python agent.py <room>` with the same `.env`. Give the candidate a token with their `name` and the `message` grant.

## How it works

1. **An interview.** The candidate's page posts the passcode and the name to `POST /api/token`. The server picks a new room name (`screen-...`) and an identity (`candidate-...`), signs a token with the name, and starts an interviewer in that room. Both tokens make the room voice-only (`max_resolution="audio"`). The interviewer may publish a microphone track, subscribe and send messages. The candidate may publish a microphone, subscribe and send messages, for the one message the page sends: **I have finished**. The page shows messages only when they come from the interviewer's identity.
2. **Questions.** The interviewer joins with `rtc.connect(token, subscribe="audio", messages=True, on_message=...)`, waits for the candidate's microphone, greets them by the name in their token (`participant.name`), and for each question sends `{"question": 2, "of": 4}` on the topic `interview.progress` and speaks the question sentence by sentence through an `rtc.AudioSource`.
3. **Answers.** The candidate's microphone is cut into utterances by loudness, and each one is transcribed and shown on the page as it comes (`rtc.send_transcript` with the candidate as `speaker`). An answer is everything said from the start of its question until the candidate is quiet for three seconds after speaking, presses **I have finished** (`interview.next`, accepted only from the candidate's identity), or reaches three minutes.
4. **The summary.** After the closing words, one `/chat/completions` request gets the questions and the answers as said, with instructions to summarise only what the candidate said, not to score, rank or recommend, and not to guess anything they did not say. `read_summary` keeps the summary, a note per question and up to five follow-up questions, and drops anything else the model adds. The record (with the answers as said) is written to `SUMMARY_DIR/<room>.json`, and the page is told on the topic `interview.done`. A candidate who leaves early gets a record of the answers so far, marked as incomplete.
5. **The recruiter.** `/recruiter` posts `RECRUITER_PASSCODE` to `POST /api/summaries` and shows each interview, latest first, with the answers next to the model's notes.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-interview-screener`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and attach a volume at `/app/summaries` so the summaries survive a deploy.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-interview-screener/render.yaml`. It asks for the same values. Add a disk at `/app/summaries` for the same reason.

Run one instance: the interviewers live in the server's process, and the summaries are files on its disk.

## Before you go live

- **A person decides.** The summary is a reading aid, and the recruiter has the candidate's own words next to it. Keep it that way: rules on automated decisions in hiring apply in many places (in the EU, AI used to evaluate candidates is high-risk under the AI Act; New York City requires bias audits of automated employment decision tools). Check what applies where you and your candidates are.
- **Tell candidates first.** Say before the interview starts that an AI asks the questions, that the answers are transcribed and summarised, who reads them, and how long you keep them. The greeting says it again.
- **Sign-in.** `ROOM_PASSCODE` stands in for a personal invitation, and `RECRUITER_PASSCODE` for your recruiters' sign-in. In your application, send each candidate a link for one interview, and store the summaries in your database with access control instead of files.
- **Accessibility.** Some candidates need more time, captions, or another way to answer. The three-minute limit and the pause are in `agent.py`; offer a person-led interview on request.
- **Transcription mistakes.** Speech-to-text gets names, accents and technical words wrong at times. The recruiter sees the transcript, not the sound; keep that in mind before judging an answer by its wording.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` (candidate) or the `RECRUITER_PASSCODE` (recruiter) of the server |
| `Cannot read questions.json` or `needs 1 to 12 "questions"` | Fix the file: a `job` and a list of 1 to 12 questions |
| An answer never ends, and **I have finished** does not appear | The interviewer is still speaking or transcribing; if it stays, check the log for `not transcribed: ...` |
| `the interview stopped: 404 ...` | Check `OPENAI_BASE_URL` (up to and including `/v1`) and `OPENAI_CHAT_MODEL` |
| The recruiter page shows answers but no summary | The model did not answer in JSON: try another model; the answers are saved anyway |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings and `questions.json`, the checks of the model's summary (JSON, a code fence, plain text, fields it adds), the file of each interview, a whole interview with scripted answers (the greeting with the candidate's name, the progress messages, the questions, the request for the summary and its instructions, the saved record and `interview.done`), an answer ended by a pause and one ended by the button (and the button ignored from anybody else), the tokens with names and grants, the HTTP answers, and the summaries refused without the recruiter passcode. No request goes to purpleUMe, a model or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
