# AI Japanese conversation tutor

A learner opens a lesson, picks a level and talks with a tutor in Japanese. A Python program joins the room as the tutor: it listens, answers in Japanese a little above the learner's level, and keeps corrections out of what it says. After each turn a second, separate prompt checks what the learner said; the corrected sentence, a one-line reason in the learner's language and new words with their readings arrive in a side panel as a room message. **もう一度** plays the last answer again and **ゆっくり** makes the tutor speak slower. The recipe is `Tutor._answer()` and `Tutor._correct()` in [`tutor.py`](tutor.py).

**Status:** This example has not been tried with a real speech or language model API: the tests and a live call in a purpleUMe room used a made-up server that answers like the OpenAI-style API. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の音声認識・言語モデル・音声合成の API では確かめていません。テストと purpleUMe のルームでの実際の通話は、OpenAI 形式の API と同じ形で答える偽物のサーバーで確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each lesson is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 lesson-hours a month during the beta. The speech and language model server is billed by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`tutor.py`](tutor.py) | The tutor: joins the room with `purpleume.rtc`, greets the learner, answers each turn with the conversation prompt, sends a correction from the second prompt on the `corrections` topic, handles `repeat` and `slow` |
| [`llm.py`](llm.py) | Speech to text (`language: ja`), chat completions and text to speech (with `speed`) over the OpenAI-style HTTP API; `parse_json()` for the correction |
| [`voice.py`](voice.py) | Cuts the learner's sound into turns by loudness, and sends a message again while messages are not open yet |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each lesson, signs the tokens and starts a tutor there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the lesson with `@purpleume/rtc`, publishes the microphone, plays the tutor, shows the captions, the corrections and the words with their readings, sends **もう一度** and **ゆっくり** to the tutor only |
| [`test_tutor.py`](test_tutor.py) | Tests with a made-up speech and language model server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` and `/audio/speech`: a hosted one, or one on your own machine (for example [Speaches](https://github.com/speaches-ai/speaches) with a Whisper model and a Japanese Kokoro voice, beside a local language model server). The speech-to-text model must know Japanese, and the chat model must write good Japanese.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-japanese-tutor
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, and the speech and language model server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode, pick a level and the language of the explanations, and click **Start the lesson**. The tutor greets you; answer in Japanese. Use headphones, so that the tutor does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL` | required | The address of the API, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | empty | The key of that server. Leave it empty for a server that needs none |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text, the answers and the corrections, text to speech, and a Japanese voice |
| `MAX_CONVERSATIONS` | `4` | Lessons at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `lesson-` | The start of the lessons' room names |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send a tutor into a room of your own application instead, run `python tutor.py <room> <learner identity> [level]` with the same `.env`.

## How it works

1. **A lesson.** The page posts the passcode, the level and the language of the explanations to `POST /api/token`. The server checks them, picks a new room name (`lesson-...`) and an identity for the learner (`learner-...`), signs the token with the API key secret (which never leaves the server) and starts a tutor in that room. Both tokens make the room voice-only (`max_resolution="audio"`). The learner may publish a microphone, subscribe and send messages (for **もう一度** and **ゆっくり**); the tutor may publish a microphone, subscribe and send messages.
2. **Listening.** The tutor joins with `rtc.connect(token, subscribe="audio", messages=True, on_message=...)` and listens only to the learner's identity. When the learner's microphone arrives, it greets them in Japanese at their level. A loudness check cuts what it hears into turns; a turn ends after 0.9 seconds of quiet, a little longer than in a chat between native speakers, because learners stop to find a word.
3. **Two prompts.** Each turn goes to `/audio/transcriptions` with `language: ja`. The text goes to the conversation prompt, which fixes the level (vocabulary, sentence length, polite form) and tells the model never to correct the learner. At the same time, the same sentence goes to a second prompt that answers with JSON: the corrected sentence, a one-line reason in the language the learner picked, and up to three words with their readings in hiragana. A learner who talks over the tutor stops the answer, but not the correction.
4. **The correction.** `check_correction()` keeps only the fields it expects and trims them, and drops the correction when the sentence was already natural. The tutor sends it with `room.send_message(..., topic="corrections", to=[learner])`. The page shows what was heard (struck through), the corrected sentence and the reason, and adds each new word to the word list with its reading over it (`<ruby>`), built from text nodes, never from HTML.
5. **Speaking.** The answer goes to `/audio/speech` with a `speed` for the level (0.85 for beginners) and is pushed into an `rtc.AudioSource`. The tutor keeps the sound of its last answer.
6. **もう一度 and ゆっくり.** The page sends `{"action": "repeat"}` or `{"action": "slow"}` on the topic `tutor.control`, addressed to the tutor only. The tutor accepts them only from the learner's identity. `repeat` plays the kept sound again, without a new request; `slow` lowers the speed by a fifth for the rest of the lesson and answers on `tutor.speed`.
7. **Captions.** `rtc.send_transcript` carries the learner's words and the tutor's answers with `language: "ja"`; `rtc.send_agent_state` says whether the tutor listens, thinks or speaks. The page shows messages only when they come from the tutor's identity.
8. The tutor leaves when it has been alone in the room for 20 seconds.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-japanese-tutor`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-japanese-tutor/render.yaml`. It asks for the same values.

Run one instance: the tutors live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session, keep the learner's level with their account, and limit how many lessons one person may start.
- **Save the lesson.** The corrections and the words go to the page only. To build a review list and choose the next lesson's topic, write them to your database from `Tutor._correct()`.
- **Misheard Japanese.** Speech-to-text misses more on learners' Japanese than on native speech, so an odd correction may come from a misheard word. The page shows what was heard next to each correction for that reason; keep it.
- **Test your models.** Try the prompts with the model you deploy, at each level. Some models correct the learner in the conversation anyway, or return JSON in a code block (which `parse_json()` accepts). Some speech servers ignore `speed`.
- **Tell people that an agent listens.** The tutor is listed like any participant, with the name `Japanese tutor`. What learners say goes to the speech and language model server you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: ...` in the log | The speech or language model server refused a request: check `OPENAI_BASE_URL`, the key and the model names |
| `no correction: no JSON object in the answer` | The chat model did not answer with JSON: try another model, or add an example answer to `CORRECT` in `tutor.py` |
| The tutor never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| The tutor answers noise, or talks to itself | Use headphones, or raise `AGENT_VAD_LEVEL` |
| **もう一度** does nothing | It works when the tutor is listening, not while it speaks or thinks |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the turns of speech, the settings, `parse_json()` and the checks of a correction, a turn through a made-up server (the Japanese transcription, the two prompts, the captions, the correction sent to the learner only, the slower voice for beginners), a correction that is not JSON, **もう一度** and **ゆっくり** from the learner and from someone else, sending again while messages open, the grants of both tokens, the passcode and the settings of a lesson, and the HTTP answers. No request goes to purpleUMe or a model server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [python-voice-agent](../python-voice-agent/).
