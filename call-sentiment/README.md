# Track the tone of a support call from its transcript

A customer and a support agent talk in a voice call; a Python program in the room transcribes both sides and asks a language model how the customer sounds after each of their turns: calm, frustrated or pleased, with a score and a one-line reason. The agent and any supervisor who opens the call see the transcript, the scores and an alert when the customer stays unhappy; the customer's page receives none of it, because the scorer sends its messages only to staff identities (`to`). When the call ends, the scores are saved with the ticket number. The recipe is `Call.turn()` in [`scorer.py`](scorer.py).

**Status:** This example has not yet been tested with a hosted speech or language model, nor on Railway or Render. It was tried against purpleUMe with a local server that answers like the OpenAI-style `/audio/transcriptions` and `/chat/completions`. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、外部の音声認識・言語モデルと Railway・Render での動作をまだ確かめていません。OpenAI 形式の `/audio/transcriptions` と `/chat/completions` と同じ形で答える手元のサーバーを使い、purpleUMe につないで確かめてあります。問題があれば Issue でお知らせください。

</details>

**A call with a customer, an agent and the scorer is three participants in an audio-only room: $0.045 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 2,200 call-hours a month during the beta. The speech and language models are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`scorer.py`](scorer.py) | The scorer: joins the call with `purpleume.rtc`, cuts each microphone into turns, scores customer turns, and sends lines and scores to staff identities only; saves the timeline |
| [`tone.py`](tone.py) | `POST /audio/transcriptions` for each turn, `POST /chat/completions` for the tone as JSON, and the average of the last three scores with its alert |
| [`server.py`](server.py) | Serves the page, checks the passcode of each role, signs the tokens and starts a scorer in each call; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins with `@purpleume/rtc` as customer, agent or supervisor; plays the call; shows the transcript and scores that arrive; lets a supervisor step in |
| [`test_scorer.py`](test_scorer.py) | Tests with made-up model endpoints and a made-up room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **A language model** behind an OpenAI-style `/chat/completions` that follows a JSON instruction: a hosted provider, or vLLM or Ollama on your machine.
- **A speech model** behind an OpenAI-style `/audio/transcriptions`: the same provider, or [Speaches](https://github.com/speaches-ai/speaches) with a Whisper model.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/call-sentiment
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, `CUSTOMER_PASSCODE` and `STAFF_PASSCODE` (12 characters or more, different from each other), and the model endpoints. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in three browser windows with the same ticket number: one as **a customer**, one as **a support agent**, and one as **a supervisor**. Use headphones. Talk as the customer and as the agent: after each customer turn, the agent and the supervisor see its tone; the customer's window shows only the call. The supervisor listens until they click **Step in**.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `CUSTOMER_PASSCODE`, `STAFF_PASSCODE` | required | At least 12 characters each; they stand in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The language model that scores the turns |
| `OPENAI_STT_MODEL` | required | The speech model |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the language model's server and key | The speech server, when it is another one |
| `CALL_LANGUAGE` | empty | The language of the calls for the speech model (`en`, `ja`) |
| `TIMELINE_DIR` | `timelines` (`/data` in the container) | Where each call's timeline is written when it ends |
| `MAX_CALLS` | `4` | Calls with a scorer at the same time; more are refused |
| `TONE_PROMPT` | empty | Instructions for the model instead of the built-in ones; keep the JSON answer |
| `SCORER_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send a scorer into a call of your own application instead, run `python scorer.py <ticket>` with the same `.env`; it joins the room `ticket-<ticket>`.

## How it works

1. **Roles.** The page posts the role, the ticket, a name and the passcode to `POST /api/token`. Customers need `CUSTOMER_PASSCODE`; agents and supervisors need `STAFF_PASSCODE`. The server gives each an identity with the role in front (`customer-...`, `agent-...`, `supervisor-...`), signs a token for the room `ticket-<number>` and, for a customer or an agent, starts a scorer there unless one is there. Every token makes the room voice-only (`max_resolution="audio"`) and leaves out the message grant: nobody on the page sends messages, so every line and score comes from the scorer.
2. **Listening.** The scorer's token has `publish: false`, `subscribe: true` and `message: true`. It joins with `rtc.connect(token, subscribe="audio", messages=True)`; the customer and the agent arrive as separate tracks, so each turn already knows who said it. A loudness check cuts each track into turns.
3. **Transcribing.** Each turn goes to `/audio/transcriptions` as a WAV file and becomes a line marked `CUSTOMER` or `AGENT`.
4. **Scoring.** After a customer turn, the last six lines go to `/chat/completions` with instructions to rate the customer's last line and answer with JSON: a label, a score from -1 to 1 and a reason. The agent's lines are context, never scored. `Trend` keeps the average of the last three scores and raises an alert when it is -0.4 or lower.
5. **Only to staff.** The scorer looks at who is in the room and sends the line (`rtc.send_transcript(..., to=staff)`) and the score (`room.send_message(..., topic="tone", to=staff)`) only to the `agent-` and `supervisor-` identities there, at most 16. The customer's page never receives them; a supervisor who opens the call later sees the scores from then on.
6. **Stepping in.** A supervisor joins without publishing and clicks **Step in** to turn on the microphone, as a third person in the call.
7. **After the call.** The scorer leaves after it has been alone in the room for 30 seconds and writes the scored turns to `TIMELINE_DIR/ticket-<number>.json`.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `call-sentiment`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and attach a volume at `/data` to keep the timelines.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `call-sentiment/render.yaml`. Add a disk at `/data` for the timelines.

Run one instance: the scorers live in the server's process.

## Before you go live

- **Sign-in.** The two passcodes stand in for your sign-in and your support tool. In your application, take the role and the identity from the session, and let a customer join only the room of their own ticket.
- **Words, not voice.** The score is read from the transcript only: tone of voice, pauses and volume are not in it. Treat a low score as a reason for a supervisor to listen, not as a rating of the agent, and show the reason next to every number.
- **Store the timeline with the ticket.** This example writes a JSON file; your application would save it in the ticket system, or post it from the scorer to your server.
- **Tell customers.** Tell customers that calls are transcribed and analysed. The scorer is listed like any participant, with the name `Tone scorer`. What is said goes to the speech and language models you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | A customer types `CUSTOMER_PASSCODE`, an agent or a supervisor `STAFF_PASSCODE` |
| `no score for a turn of ...: no JSON in the answer` or `unknown label` | The model did not follow the format: use a model that follows instructions, or adjust `TONE_PROMPT` and keep the JSON |
| `no score for a turn of ...: 404 ...` | Check `OPENAI_CHAT_MODEL` and `OPENAI_STT_MODEL`: they are the provider's names of the models |
| The agent sees lines but no scores | Scores come after customer turns only: the customer has to speak |
| No lines at all, and the log shows no `listening to ...` line | The scorer did not join: check the log for `the scorer could not stay in ...` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the parsing of the model's answer (also in a code fence, out of range, wrong label), the average and the alert, a transcription and a score through made-up endpoints (the key, the lines sent), the cutting into turns, a call where four turns go to the staff identities only and the third low score raises the alert, a call with no staff in the room, the retry while the message connection opens, the timeline file, the grants of both tokens, the passcodes of each role, and the HTTP answers. No request goes to purpleUMe or a model.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
