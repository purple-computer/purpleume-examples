# Voice agent with Groq

A vocabulary quiz host that players talk to from a web page, where the time between the player's last word and the host's reply matters most. A Python program joins the room as a participant, transcribes each answer with a Whisper model on Groq, streams the host's reaction and the next question from an open model on Groq through its OpenAI-compatible `/chat/completions`, and speaks it sentence by sentence. It logs how long each step took. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Groq.chat()` in [`groq.py`](groq.py).

**Status:** This example has not been tried with the real Groq API or a real speech server: the tests and a live call in a purpleUMe room used stand-ins that answer like those APIs. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Groq の API と本物の音声サーバーでは確かめていません。テストと purpleUMe のルームでの実際の通話は、同じ形で答える偽物で確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each game is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 game-hours a month during the beta. Groq is billed by Groq, and a speech server of your own by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The host: joins the room with `purpleume.rtc`, cuts what it hears into utterances, streams the answer and speaks each sentence, logs the time of each step, stops when the player talks over it |
| [`groq.py`](groq.py) | `POST /chat/completions` with `stream: true` and the quiz host's system prompt; one more try when Groq asks to wait a few seconds (429); `sentences()` |
| [`speech.py`](speech.py) | Speech to text with Groq's `/audio/transcriptions`, and text to speech with `/audio/speech` on Groq or another server |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and the agent's state |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Groq API (server-sent events, transcription) and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **A Groq API key** from the [Groq console](https://console.groq.com/). `.env.example` names an open chat model and a Whisper model on Groq; check the model list of your account.
- **A voice**: a text-to-speech model that Groq offers for your language (leave `SPEECH_BASE_URL` empty), or a server with the OpenAI-style `/audio/speech`, for example [Speaches](https://github.com/speaches-ai/speaches) on your machine.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-groq
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `OPENAI_API_KEY` (the Groq key) and the voice. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Say "start the quiz" and answer the questions. Use headphones, so that the host does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required | Groq's OpenAI-compatible API (`https://api.groq.com/openai/v1`) and the key |
| `OPENAI_CHAT_MODEL`, `OPENAI_STT_MODEL` | required | The chat model and the Whisper model on Groq |
| `MAX_CONVERSATIONS` | `4` | Games at the same time; more are refused until one ends |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | Groq and its key | The text-to-speech server, when it is another one |
| `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The text-to-speech model and the voice |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...): sent to Whisper and to the model |
| `AGENT_PROMPT` | empty | Instructions for the model instead of the quiz host's |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send the host into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A game.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`groq-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The host joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the player's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances. Each one goes to Groq's `/audio/transcriptions` as one short WAV file, with `language` from `AGENT_LANGUAGE`: an answer in a quiz is short and has a clear end, so a file per answer is enough.
3. **Asking the model.** The conversation (the last 20 messages) goes to `/chat/completions` with `stream: true` and a system prompt that makes the model a quiz host: one question at a time, one sentence on whether the answer is right, no lists or markdown, since the text is spoken. When Groq answers `429` with a `retry-after` of 5 seconds or less, the request is tried once more after that wait; a longer wait goes to the log as an error, and the host goes back to listening.
4. **Speaking.** `sentences()` joins the streamed text and gives back each complete sentence. Each one is synthesised with `/audio/speech` and pushed into an `rtc.AudioSource` while the next one is made. When the player talks over the host, it cancels the answer, which closes the stream to Groq, and drops the sound that was not sent yet (`AudioSource.clear()`). What was heard before the interruption is what goes into the conversation. The log shows `transcription ... ms, first sentence and its voice ... ms` for each turn, so you can see which step makes players wait.
5. **Captions and state.** `rtc.send_transcript` carries the player's words and the answer as it grows; `rtc.send_agent_state` tells the page whether the host is listening, thinking or speaking.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-groq`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-groq/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. A speech server of your own must be reachable from the service.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many games one person may start.
- **Your questions.** The model makes up the questions from the prompt. For a real game, put your question list and the correct answers in `AGENT_PROMPT`, or keep the score in your own code and send it to the page as a message.
- **Measure the first word.** Measure the time from the end of an utterance to the first spoken word. Read the log line of each turn, try other models on Groq, and keep the text-to-speech server close to this service: with Groq the voice is often the slowest step.
- **Rate limits.** Each turn is two requests to Groq (Whisper and the chat model), and free and low tiers have tight per-minute limits. Count the requests of a game and set `MAX_CONVERSATIONS` to what your key carries.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Quiz host`. What players say goes to Groq, and the host's answers go to the text-to-speech server.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the speech models and voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: 401 ...` | Check `OPENAI_API_KEY` (the Groq key) |
| `no answer: 404 ...` or `model_not_found` | Check `OPENAI_CHAT_MODEL` and `OPENAI_STT_MODEL` against the models of your account |
| `no answer: 429 ...` | The rate limit of the key: lower `MAX_CONVERSATIONS` or move to a higher tier |
| `no answer: ...` with `/audio/speech` in it | The text-to-speech server: check `SPEECH_BASE_URL`, `SPEECH_API_KEY`, `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE` |
| The host never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the streamed answer from a made-up Groq API (the path, the key, the model and the system prompt), a 429 tried once more and a long wait that is not, which key goes to which server, the cutting into sentences, two turns through the made-up speech server and API (what is spoken, the captions and the agent's state), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, Groq or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
