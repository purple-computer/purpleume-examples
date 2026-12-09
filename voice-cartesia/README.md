# Voice agent with Cartesia

The speaking half of a voice agent, with Cartesia. A Python program joins the room as a participant, turns what the caller says into text and streams an answer from a chat model. It keeps one WebSocket to Cartesia for the call, hands each sentence to Cartesia as soon as the model has written it, in one Cartesia context per answer, and pushes the raw PCM that comes back into the agent's audio track. The captions follow the times of the words that Cartesia sends with the sound. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and the `Voice` and `Context` classes in [`voice.py`](voice.py).

**Status:** This example has not been tried with the real Cartesia or OpenAI API, nor on Railway or Render. It was tried against purpleUMe with made-up servers in their place: the agent joined, heard the caller, and its voice and word-by-word captions reached the page. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Cartesia・OpenAI の API では確かめていません。Railway・Render での動作もまだです。それぞれの代わりに偽のサーバーを使って purpleUMe につなぎ、エージェントが部屋に入って相手の声を聞き、声と単語ごとの字幕がページに届くところまで確かめてあります。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. Cartesia bills the voice, and OpenAI (or the server you use) bills speech to text and the chat model. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, feeds the answer to Cartesia while it is written, pushes the sound into its track and sends each word as a caption when it plays; stops when the caller talks over it |
| [`voice.py`](voice.py) | One WebSocket to Cartesia per call; a context per answer with `continue`, raw `pcm_s16le` at 24 kHz, word timestamps, cancel |
| [`llm.py`](llm.py) | Speech to text (`/audio/transcriptions`), the streamed answer (`/chat/completions`) and `sentences()` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows its state and the captions |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Cartesia WebSocket and OpenAI |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, a Cartesia API key, and an OpenAI API key (or another server with the OpenAI-style `/audio/transcriptions` and `/chat/completions`).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In Cartesia, create an API key, pick a voice and copy its ID.
3. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/voice-cartesia
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `OPENAI_API_KEY`, `CARTESIA_API_KEY` and `CARTESIA_VOICE_ID`. Then start the server:

   ```sh
   python server.py
   ```

5. Open http://localhost:3000, type the passcode and click **Start talking**. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `CARTESIA_API_KEY`, `CARTESIA_VOICE_ID` | required | The key and the voice |
| `CARTESIA_MODEL` | `sonic-2` | The Cartesia model |
| `CARTESIA_URL` | `wss://api.cartesia.ai/tts/websocket` | Another address, such as a proxy |
| `OPENAI_API_KEY` | required | For speech to text and the chat model |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Another server with the same API |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | `gpt-4o-mini-transcribe`, `gpt-4o-mini` | What hears the caller and what writes the answer |
| `AGENT_LANGUAGE` | empty (`en` for the voice) | The language that is heard and spoken (`en`, `ja`, ...) |
| `AGENT_NAME`, `AGENT_PROMPT` | `Assistant`, empty | The agent's name in the room and instructions for the chat model |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`voice-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`). The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the caller's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions`.
3. **One WebSocket for the call.** The agent opens Cartesia's WebSocket when it first speaks, with the key in the `X-API-Key` header (not in the URL, where logs would keep it), and keeps it for the call. If Cartesia closes it, the next answer opens it again.
4. **One context per answer.** The conversation goes to `/chat/completions` with `stream: true`. As soon as `sentences()` has a complete sentence, it goes to Cartesia with the answer's `context_id` and `"continue": true`, so Cartesia speaks the answer with connected intonation while the model is still writing. An empty last input with `"continue": false` tells Cartesia to finish, and Cartesia sends `done`.
5. **The sound.** Every request asks for `{"container": "raw", "encoding": "pcm_s16le", "sample_rate": 24000}`, the rate of the agent's `rtc.AudioSource`, so the chunks go into the track without decoding or resampling. `AudioSource` sends them at the speed they play.
6. **Captions when the words play.** With `add_timestamps`, Cartesia sends the words of the sound that comes next with their start times. The agent knows how much sound was pushed before them and how long the queue is, and sends the caption with `rtc.send_transcript` when each word plays. The state (`thinking`, `speaking`, `listening`) goes on the topic `agent.state`.
7. **Talking over the agent.** When the caller starts to speak, the agent cancels the answer: the chat stream is closed, `{"context_id": ..., "cancel": true}` stops Cartesia on that context only, the captions of the words not played are cancelled, and the queued sound is dropped (`AudioSource.clear()`). Only the words the caller heard go into the conversation.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `voice-cartesia`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `voice-cartesia/render.yaml`. It asks for the secret, the passcode and both keys.

Run one instance: the agents live in the server's process. Each agent has its own WebSocket and its own contexts, so cancelling the answer of one call never cuts another.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Measure the first word.** Measure the time from the end of an utterance to the first sound, and tune how short a sentence may be before it goes to Cartesia (`SHORTEST` in [`llm.py`](llm.py)) until that time is steady.
- **Check the version.** Requests carry `Cartesia-Version: 2025-04-16` (`VERSION` in [`voice.py`](voice.py)). When you move to a newer version, check the fields of the requests and of the answers against Cartesia's documentation.
- **Tell people that an agent listens and that the voice is generated.** The agent is listed like any participant, with the name you set. What callers say goes to the speech and chat servers, and what the agent says goes to Cartesia.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: server rejected WebSocket connection: HTTP 401` | Check `CARTESIA_API_KEY` |
| `no answer: Cartesia: ...voice...` | Check `CARTESIA_VOICE_ID`, and that the voice speaks `AGENT_LANGUAGE` |
| `no answer: Cartesia: the connection was closed` | Cartesia closed the WebSocket in the middle of an answer; the next answer opens it again |
| `no answer: chat: 401 ...` | Check `OPENAI_API_KEY` |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| The agent answers itself | Use headphones: it hears its own voice through your microphone |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the cutting into utterances and into sentences, the requests on Cartesia's WebSocket (the headers, one `context_id` per answer, `continue`, the output format, the timestamps), an error and a cancel, a whole turn through a made-up Cartesia and OpenAI (the sentences handed over while written, the sound, the states and the captions word by word), an answer cut off by the caller (the context is cancelled and only what was heard is kept), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, Cartesia or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
