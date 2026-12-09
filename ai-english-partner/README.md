# AI English conversation partner

A learner picks a level and a topic, and a Python program joins the room as their conversation partner. It opens with a question, listens to each answer, replies in English at the learner's level (slower speech and simpler words for beginners) and asks the next question. When the learner made a mistake, the model also writes one short tip: the tip appears on the page as a card and is never spoken, so the conversation keeps its flow. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Partner.answer()` in [`partner.py`](partner.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against a real model or speech service: its tests and our call through purpleUMe used a made-up OpenAI-compatible server. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の言語モデル・音声認識・音声合成での動作をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each practice session is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 session-hours a month during the beta. The model and the speech requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The partner in the room: joins with `purpleume.rtc`, asks the opening question, cuts what it hears into utterances, speaks each reply at the level's speed and sends the tips to the learner |
| [`partner.py`](partner.py) | The levels and topics, the instructions for the model, `POST /chat/completions` and the reading of its `{"reply", "tip"}` answer |
| [`speech.py`](speech.py) | Speech to text in English and text to speech with a `speed`, over the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves the page, checks the passcode, the level and the topic, picks a room for each session, signs the tokens and starts a partner there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the partner, shows the conversation and the tips |
| [`test_agent.py`](test_agent.py) | Tests with a made-up model and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions`, `/audio/transcriptions` and `/audio/speech`: a hosted provider, or servers of your own (for example vLLM for the model and [Speaches](https://github.com/speaches-ai/speaches) for the speech).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-english-partner
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the servers and the model names. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode, pick a level and a topic and click **Start practising**. Answer the question; say something with a mistake ("Yesterday I goed to the beach") to see a tip. Use headphones, so that the partner does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The model server, its key and the model's name there |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the model server and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Sessions at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `english-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the partner into a room of your own application instead, run `python agent.py <room> <level> <topic>` with the same `.env`, for example `python agent.py my-room beginner travel`.

## How it works

1. **A session.** The page posts the passcode, the level and the topic to `POST /api/token`. The server checks them against its own lists (`LEVELS` and `TOPICS` in `partner.py`), picks a new room name (`english-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts a partner in that room. Both tokens make the room voice-only (`max_resolution="audio"`). The partner may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption and tip on the page comes from the partner.
2. **The opening.** The partner joins with `rtc.connect(token, subscribe="audio", messages=True)`. When the learner's microphone arrives, it speaks the topic's opening question, which is also the first message of the conversation the model sees.
3. **Listening.** The learner's microphone is read as 16-bit PCM at 24 kHz and cut into utterances by loudness. Each one goes to `/audio/transcriptions` with `language: en`.
4. **Reply and tip.** One `/chat/completions` request per turn, with instructions for the level and the topic, asks for `{"reply": "...", "tip": "..."}`. Only the reply goes back into the conversation; a model that answers with plain text still gets its text spoken, without a tip.
5. **Speaking.** The reply is cut into sentences; each one is synthesised with the level's `speed` (0.85 for beginners, 1.1 for advanced) and pushed into an `rtc.AudioSource` while the next one is made. When the learner talks over the partner, it stops and drops the sound that was not sent yet (`AudioSource.clear()`).
6. **Messages to the page.** `rtc.send_agent_state` (topic `agent.state`) and `rtc.send_transcript` (topic `transcript`) carry the state and the conversation. A tip goes with `send_message(..., topic="coach.tip", to=[learner])` as `{"said": "...", "tip": "..."}`. The page trusts these messages only from the partner's identity.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-english-partner`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-english-partner/render.yaml`. It asks for the same values.

Run one instance: the partners live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many minutes one learner may use.
- **What the tips can see.** A speech-to-text model can write what the speaker meant rather than what they said, so small grammar slips can disappear before the model sees them, and pronunciation is not judged at all. Try the speech model you deploy with recordings of your learners, and say on the page what the tips cover.
- **Speed.** Not every speech server honours `speed`. If yours ignores it, pick a slower voice for beginners instead.
- **Keep the history.** The conversation lives in the process and ends with the session. To show progress over time, store the tips per learner on your server (the partner already has them in `Agent._converse`).
- **Tell people that an AI listens.** The partner is listed like any participant, with the name `English partner`. What learners say goes to the speech and model servers you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: 404 ...` | Check `OPENAI_BASE_URL` (up to and including `/v1`) and `OPENAI_CHAT_MODEL` |
| The partner speaks, but no tips ever appear | The model does not answer in JSON: try another model, or add an example answer to `PROMPT` in `partner.py` |
| `could not open the conversation: ...` | The speech server refused `/audio/speech`: check `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE` |
| The partner never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the levels and topics, the reading of the model's answer (JSON, JSON in a code fence, plain text), the opening question and one turn through a made-up model and speech server (English as the language of the speech, the beginner's speed, the tip sent only to the learner and never spoken), an error of the model, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, a model or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
