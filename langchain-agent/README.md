# A LangChain agent as a voice participant, in Python

A Python program joins a call as a participant called `agent`. It listens to every microphone, sends each utterance to the OpenAI-style `POST /audio/transcriptions`, and hands the text to a LangChain agent (`create_agent` with `ChatOpenAI`) that can call tools. The answer is made into speech with `POST /audio/speech` sentence by sentence and spoken into the room, while both sides go to the room as captions and the agent tells the room whether it is listening, thinking or speaking. A question typed in your app and sent on the topic `agent.ask` gets the same treatment. When somebody talks over the agent, it stops speaking. The recipe is `VoiceAgent.converse()` in [`agent.py`](agent.py); the tools are in [`brain.py`](brain.py).

**Status:** This example has not yet been tested on Railway or Render, and not with a real chat, speech-to-text or text-to-speech API: the checks used a stand-in server that answers like `/chat/completions` (with a tool call), `/audio/transcriptions` and `/audio/speech`, so how well a real model picks a tool and how the voice sounds are not checked. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物のチャット・文字起こし・音声合成の API での動作をまだ確かめていません（確認には `/chat/completions`（ツール呼び出しつき）・`/audio/transcriptions`・`/audio/speech` と同じ形で答える代わりのサーバーを使ったので、本物のモデルがツールを正しく選べるか、声がどう聞こえるかは確かめていません）。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The agent adds one participant to the room: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 agent-hours a month in 720p rooms during the beta. The model, speech to text and text to speech are billed by their provider. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | `run()` joins with `purpleume.rtc`, listens to each microphone and publishes the agent's voice; `VoiceAgent` cuts utterances, answers, and stops when interrupted |
| [`brain.py`](brain.py) | The LangChain agent: `create_agent()` with `ChatOpenAI`, the two tools `lookup_order` and `opening_hours` with made-up data, and the conversation history |
| [`speech.py`](speech.py) | `POST /audio/transcriptions` with a WAV file of one utterance, and `POST /audio/speech` for each sentence of the answer |
| [`server.py`](server.py) | `POST /api/agent`, `POST /api/agent/stop`, `GET /api/agent`, `GET /healthz` |
| [`test_agent.py`](test_agent.py) | Tests with a made-up AI server and a fake room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions` (with tool calls), `/audio/transcriptions` and `/audio/speech` (OpenAI, or servers of your own). Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/langchain-agent
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. `OPENAI_BASE_URL` and the models are set for OpenAI; change them for another server, and set `SPEECH_BASE_URL` when speech comes from a different server than the chat model. Start the server:

   ```sh
   python server.py
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 and click **Join**. Send the agent into its room:

   ```sh
   curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/agent
   ```

5. Ask "Where is order A1001?" or "Are you open on Saturday?". The agent calls a tool and answers by voice. The page receives the captions as `message` events on the topic `transcript` and the agent's state on `agent.state`:

   ```json
   {"segment": "agent-2", "text": "Order A1001 shipped on December 8 and arrives on December 10.", "final": true}
   ```

6. Stop it with `POST /api/agent/stop` and the same body. `GET /api/agent` lists the rooms it is in.

If nobody stops it, the agent leaves 30 seconds after the last person. For one room without the server, run `python agent.py <room>`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the agent's token on this server |
| `HOST_PASSCODE` | required | 12 or more characters; the Bearer token of every `/api` route |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The chat server and its key |
| `OPENAI_CHAT_MODEL` | required | The model behind the LangChain agent; it has to support tool calls |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | `OPENAI_BASE_URL`, `OPENAI_API_KEY` | The speech server and its key, when it is another server |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | Speech to text, text to speech and the voice |
| `AGENT_LANGUAGE` | empty | The language spoken (`en`, `ja`, ...); empty: the server detects it |
| `AGENT_PROMPT` | the shop assistant | Instructions for the model |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `MAX_ROOMS` | `4` | Rooms with an agent at the same time |
| `PORT` | `8080` | The port of the server |

## How it works

1. **Token.** The agent's token is signed on the server with `AccessToken(secret).mint(...)`, identity `agent`, and the grants written out: `Grants(publish=True, subscribe=True, sources=["microphone"], message=True)`. It joins with `rtc.connect(token, subscribe="audio", messages=True, on_event=..., on_message=..., get_token=...)` and publishes an `rtc.AudioSource(24000)` as its voice.
2. **Utterances.** Each microphone track is read with `track.stream(24000)` and cut into utterances by loudness. Each utterance goes to `/audio/transcriptions`; the text goes into the room as a caption with the speaker (`rtc.send_transcript`).
3. **The agent.** `Brain.answer()` passes the text, with the speaker's name and the last 20 messages of the conversation, to the LangChain agent. It calls `lookup_order` or `opening_hours` when it needs them and returns the answer. Replace the made-up data with calls to your backend. Each room gets a new conversation.
4. **Speaking.** The answer is split into sentences. Each one is made into speech with `/audio/speech` and pushed into the `AudioSource`, so the first sentence plays while the next one is made. The caption grows with each sentence (`final: false`) and ends with the whole answer (`final: true`). The state goes `thinking`, `speaking`, `listening` with `rtc.send_agent_state`.
5. **Interruptions.** When somebody starts to speak while the agent answers, the answer is cancelled (the model call or the speech) and `voice.clear()` drops the sound not yet played.
6. **Typed questions.** A message `{"text": "..."}` on the topic `agent.ask` is answered like an utterance. Right after joining, the message connection can still answer `not_connected`; `send_again()` tries the captions and states again for a few seconds.

### Talk to the agent from your app

```js
room.on('message', ({ topic, payload, from }) => {
  if (from?.identity !== 'agent') return;
  if (topic === 'agent.state') showAgentState(JSON.parse(payload).state); // listening, thinking, speaking
  if (topic === 'transcript') showCaption(JSON.parse(payload));
});
await room.sendMessage(JSON.stringify({ text: 'Are you open on Saturday?' }), { topic: 'agent.ask' });
```

## Deploy it

- **Railway.** Create a service from this repository with the root directory `langchain-agent`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `langchain-agent/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process.

## Before you go live

- **Tell people it is an AI.** The agent is in the participant list with the name `Shop assistant`. Say that it is an AI and that what people say goes to the AI servers you configured.
- **Sign-in.** `HOST_PASSCODE` stands in for your sign-in. In your application, let only the room's host start and stop the agent.
- **Tools that change data.** The two tools here only read. For a tool that cancels an order or books a slot, check who is asking in the tool itself, and have the agent confirm by voice before it acts.
- **Answer time.** Each answer waits for speech to text, one or more model calls and the first sentence of speech. A model close to the server, and short answers (the prompt asks for one to three sentences), keep the pause short.
- **Licences.** LangChain is MIT-licensed and the `openai` package Apache-2.0. `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or the API's answer | Add the variable to `.env` or the service's variables and restart |
| `401 Send Authorization: Bearer <HOST_PASSCODE>` | Send the `HOST_PASSCODE` of the server |
| `no answer: ...` in the log | The chat or speech server refused the request; the message says which and why |
| The agent never calls a tool | Use a model that supports tool calls (`tools` in `/chat/completions`) |
| The agent does not react to speech | Speak louder, or lower `AGENT_VAD_LEVEL` |
| The agent stops in the middle of every answer | Noise counts as speech and interrupts it: raise `AGENT_VAD_LEVEL`, or use headphones |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the settings, the agent's grants, the tools, the trimming of the history, the cutting of utterances and sentences, the conversation history across two questions, an utterance through a made-up AI server (a tool call, then the answer) to speech, captions and states in a fake room (with a first message refused as `not_connected`), a typed question on `agent.ask`, an interruption, the passcode and the HTTP answers. No request goes to purpleUMe or an AI server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
