# Voice agent with a local model through Ollama

A Python program joins a room as a participant, listens to the person in it and answers with a model served by [Ollama](https://ollama.com/) on your own machine. Speech recognition and speech synthesis run on the same machine through a local speech server, so the words of the conversation do not go to a hosted model. The answer streams from Ollama and is spoken sentence by sentence, so the first words play while the model is still writing the rest. The recipe is `Agent._converse()` in [`agent.py`](agent.py).

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. Ollama and the speech models run on your machine and are not billed by purpleUMe. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, streams the answer from Ollama and speaks each sentence; stops when it is talked over |
| [`ollama.py`](ollama.py) | `POST /api/chat` of Ollama with `stream: true`, read line by line, and `sentences()`, which cuts the stream at the ends of sentences |
| [`speech.py`](speech.py) | Speech to text and text to speech over the OpenAI-style API of a local speech server |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room and a model for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent and shows the captions and what the agent is doing |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Ollama and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and on the same machine (best one with a GPU):

- **Ollama** with the models you want to offer, for example `ollama pull llama3.2:3b` and `ollama pull qwen2.5:14b`.
- **A speech server** with the OpenAI-style `/audio/transcriptions` and `/audio/speech`, for example [Speaches](https://github.com/speaches-ai/speaches) (Whisper models for recognition, Kokoro for speech). Choose model sizes so that the speech models and the language model fit in the GPU's memory together.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ollama-voice-agent
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `OLLAMA_MODELS` and the speech server's address and models. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode, pick a model and click **Start talking**. Say something and stop: the agent answers with the model you picked. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | Where Ollama answers |
| `OLLAMA_MODELS` | required | The models a conversation may use, comma-separated; the first is the default |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `OPENAI_BASE_URL` | required | The speech server, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | empty | The speech server's key, if it needs one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_LANGUAGE`, `AGENT_PROMPT` | empty | The language that is spoken (`en`, `ja`, ...) and instructions for the model |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an agent into a room of your own application instead, run `python agent.py <room> [model]`. It reads the same `.env` and leaves when it has been alone in the room for 30 seconds.

## How it works

1. **A conversation.** The page posts the passcode and the chosen model to `POST /api/token`. The server checks the passcode, accepts only a model listed in `OLLAMA_MODELS`, picks a new room name (`ollama-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. When `MAX_CONVERSATIONS` agents are busy, it answers 503 and the page says so.
2. **Tokens.** Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The grants are written out: the agent may publish a microphone track (its voice), subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent. When the SDK has to reconnect, the page asks for a new token for the same room and identity, and the server gives one only for a conversation that is still going on.
3. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the person's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances: speech starts when a few 20 ms chunks in a row are loud, and ends after 0.7 seconds of quiet.
4. **Answering.** Each utterance goes to the speech server as a WAV file and comes back as text. The text, with the conversation so far, goes to Ollama's `POST /api/chat` with `stream: true`. Ollama answers with one JSON object per line; `sentences()` joins the pieces and gives back each complete sentence. Each sentence is synthesised and pushed into an `rtc.AudioSource`, which sends it at the speed it is played, while the next sentence is being made.
5. **Interruptions.** When the person starts talking while the agent speaks, the agent cancels the answer, which closes the stream to Ollama and stops the generation, and drops the sound that was not sent yet (`AudioSource.clear()`). Only what was spoken goes into the conversation's history.
6. **What the page shows.** The agent sends `listening`, `thinking` or `speaking` with `rtc.send_agent_state` and the captions with `rtc.send_transcript`: the person's words, and the answer as it grows (one `segment`, `final` at the end). The page shows these only when they come from the agent's identity.
7. **Leaving.** The agent leaves when it has been alone in the room for 30 seconds. Its minutes count like those of any participant.

## Deploy it

Run the server on the GPU machine itself, or on a container host on the same private network as Ollama and the speech server. The agent connects out to purpleUMe like a browser does; the page needs to be reachable by your users.

- **Railway.** Create a service from this repository with the root directory `ollama-voice-agent`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ollama-voice-agent/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. Ollama has no authentication of its own; if it is reached over a network, put it behind a private network or a proxy that checks a key.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Measure what one GPU carries.** Measure the time to the first spoken word with the models you chose, and how many conversations at the same time keep it acceptable; set `MAX_CONVERSATIONS` to that. Ollama queues requests beyond its own parallel limit (`OLLAMA_NUM_PARALLEL`), and a queued answer is a silent agent.
- **Keep the models warm.** The first request after Ollama has unloaded a model waits for it to load again. The agent asks Ollama to keep the model for 10 minutes (`keep_alive`); with several models offered, check that they fit in memory together.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Voice agent (Ollama)`. What people say goes to the speech server and Ollama you configured, and nowhere else from this program.
- **The loudness check is minimal.** It works in a quiet room with headphones. For noisy rooms, use a voice activity detection model.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of each model you offer, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `Every agent is busy` | `MAX_CONVERSATIONS` conversations are going on; wait, or raise it if the GPU keeps up |
| `no answer: 404 {"error":"model ... not found"}` | Pull the model with `ollama pull`, or remove it from `OLLAMA_MODELS` |
| `no answer: ...` with a connection error | Ollama or the speech server is not reachable at `OLLAMA_URL` or `OPENAI_BASE_URL` (from a container, `127.0.0.1` is the container itself) |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| The first answer takes long | The model is loading; later answers are faster while it stays loaded |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the utterance detector, the settings, the choice of model, Ollama's streamed answer and its errors with a made-up server, the cutting into sentences (English and Japanese), one whole turn through made-up speech and Ollama servers, the grants of both tokens, the passcode, and the HTTP answers (busy, a new token for the same conversation, a missing setting). No request goes to purpleUMe, Ollama or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [Ollama's chat API](https://github.com/ollama/ollama/blob/main/docs/api.md#generate-a-chat-completion).
