# Voice agent with OpenAI text to speech

A voice agent whose voice comes from OpenAI's speech endpoint. A Python program joins the room as a participant, turns what the caller says into text, streams an answer from a chat model, and sends each sentence to `/audio/speech` with `response_format: "pcm"`. The PCM is pushed into the agent's audio track as it arrives, so the first sentence plays while the next one is made, and each sentence is sent as a caption when it starts to play. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Voice.stream()` in [`voice.py`](voice.py).

**Status:** This example has not been tried with the real OpenAI API, nor on Railway or Render. It was tried against purpleUMe with a made-up server in place of OpenAI: the agent joined, heard the caller, and its voice and captions reached the page. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の OpenAI の API では確かめていません。Railway・Render での動作もまだです。OpenAI の代わりに偽のサーバーを使って purpleUMe につなぎ、エージェントが部屋に入って相手の声を聞き、声と字幕がページに届くところまで確かめてあります。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. OpenAI bills speech to text, the chat model and text to speech to your OpenAI account. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, speaks each sentence of the answer and sends its caption when it starts to play; stops when the caller talks over it |
| [`voice.py`](voice.py) | `POST /audio/speech` with `response_format: "pcm"` (24 kHz, 16-bit, mono), read as a stream; speaking instructions on models that take them |
| [`llm.py`](llm.py) | Speech to text (`/audio/transcriptions`), the streamed answer (`/chat/completions`) and `sentences()` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows its state and the captions |
| [`test_agent.py`](test_agent.py) | Tests with a made-up OpenAI |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account and an OpenAI API key.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/voice-openai-tts
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_API_KEY` | required | One key for speech to text, the chat model and the voice |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Another server with the same API, such as a proxy |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | `gpt-4o-mini-transcribe`, `gpt-4o-mini` | What hears the caller and what writes the answer |
| `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | `gpt-4o-mini-tts`, `alloy` | The voice |
| `OPENAI_TTS_INSTRUCTIONS` | empty | How the agent speaks, for example `Speak calmly and slowly.`; left out for `tts-1` and `tts-1-hd`, which refuse it |
| `AGENT_NAME` | `Assistant` | The agent's name in the room and on the page |
| `AGENT_LANGUAGE`, `AGENT_PROMPT` | empty | The language that is spoken (`en`, `ja`, ...) and instructions for the chat model |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`voice-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`). The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the caller's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions`.
3. **The answer, sentence by sentence.** The conversation goes to `/chat/completions` with `stream: true`. `sentences()` gives back each complete sentence as the model writes it, and keeps a short one together with the next, so that it does not sound cut off.
4. **The voice.** Each sentence goes to `/audio/speech` with the model, the voice, the instructions and `response_format: "pcm"`: 24 kHz 16-bit mono PCM, the rate of the agent's `rtc.AudioSource`, so nothing is decoded or resampled. The body is read as a stream and pushed into the track as it arrives. One request is open at a time: the next sentence is requested when the previous one has arrived, while it is still playing.
5. **Captions when the sentence plays.** When the first sound of a sentence is pushed, `AudioSource.queued` says how long the sound before it takes to play. The caption is sent with `rtc.send_transcript` after that time, so the page shows the sentence as the caller hears it. The agent's state (`thinking`, `speaking`, `listening`) goes on the topic `agent.state`.
6. **Talking over the agent.** When the caller starts to speak, the agent cancels the answer, which closes the open streams to OpenAI, cancels the captions of the sentences that were not played, and drops the queued sound (`AudioSource.clear()`). Only what the caller heard goes into the conversation.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `voice-openai-tts`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `voice-openai-tts/render.yaml`. It asks for the secret, the passcode and the OpenAI key.

Run one instance: the agents live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **One key, one rate limit.** Speech to text, the chat model and the voice share the limits of your OpenAI organisation. Under load, speech requests compete with chat requests: watch for `429` answers and size your limits for all three.
- **Measure the first word.** Measure the time from the end of an utterance to the first sound, with the model and voice you deploy. Short sentences start sooner but can sound less connected; `SHORTEST` in [`llm.py`](llm.py) sets how short a sentence may be before it waits for the next one.
- **Tell people that an agent listens and that the voice is generated.** The agent is listed like any participant, with the name you set. What callers say goes to OpenAI.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: speech: 400 ...instructions...` | The model does not take instructions: empty `OPENAI_TTS_INSTRUCTIONS`, or use `gpt-4o-mini-tts` |
| `no answer: speech: 429 ...` or `chat: 429 ...` | The OpenAI rate limit: lower `MAX_CONVERSATIONS` or raise the limits of your organisation |
| The voice is too fast and high, or too slow and low | A server that answers `pcm` at another rate than 24 kHz: change `RATE` in [`voice.py`](voice.py) to its rate |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| The agent answers itself | Use headphones: it hears its own voice through your microphone |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the cutting into utterances and into sentences, the streamed PCM (also when a sample is split across two pieces), the instructions and the models that refuse them, an error of the endpoint, a whole turn through a made-up OpenAI (the sentences spoken, the states and the captions in order), an answer cut off by the caller (the captions not played are cancelled and only what was heard is kept), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
