# Voice agent with Deepgram and ElevenLabs

A voice assistant that puts two speech services around the language model you choose: Deepgram turns what the user says into text, and ElevenLabs turns the answer into a voice. A Python program joins the room as a participant, sends each utterance to Deepgram, streams the answer from any OpenAI-style `/chat/completions`, and sends each sentence to ElevenLabs' streaming endpoint, playing the voice while ElevenLabs is still making it. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Speech` in [`speech.py`](speech.py).

**Status:** This example has not been tried with the real Deepgram, ElevenLabs or language model APIs: the tests and a live call in a purpleUMe room used stand-ins that answer like those APIs. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Deepgram・ElevenLabs・言語モデルの API では確かめていません。テストと purpleUMe のルームでの実際の通話は、同じ形で答える偽物で確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. Deepgram, ElevenLabs and the language model bill you on your own accounts with them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, streams the answer, sends each sentence to ElevenLabs and plays it as it arrives, stops when the user talks over it |
| [`speech.py`](speech.py) | Deepgram `POST /v1/listen` (one WAV file per utterance) and ElevenLabs `POST /v1/text-to-speech/<voice>/stream` with `output_format=pcm_24000`, read in pieces |
| [`llm.py`](llm.py) | `POST /chat/completions` with `stream: true` on any OpenAI-style server; `sentences()` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and the agent's state |
| [`test_agent.py`](test_agent.py) | Tests with made-up Deepgram, ElevenLabs and language model APIs |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **A Deepgram API key** from the [Deepgram console](https://console.deepgram.com/).
- **An ElevenLabs API key** and the ID of a voice, from [ElevenLabs](https://elevenlabs.io/) (the voice library shows the ID of each voice).
- **A language model** with the OpenAI-style `/chat/completions`: OpenAI, a hosted open model, or [Ollama](https://ollama.com/) on your machine (`http://127.0.0.1:11434/v1`).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-deepgram-elevenlabs
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the Deepgram and ElevenLabs keys, the voice ID and the language model. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Ask something. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `DEEPGRAM_API_KEY` | required | The Deepgram key |
| `DEEPGRAM_MODEL` | `nova-3` | The Deepgram model |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | required | The ElevenLabs key and the voice |
| `ELEVENLABS_MODEL_ID` | `eleven_flash_v2_5` | The ElevenLabs model |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The language model's server, its key and the model |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...): sent to Deepgram, ElevenLabs and the model |
| `AGENT_PROMPT` | empty | Instructions for the model |
| `DEEPGRAM_BASE_URL`, `ELEVENLABS_BASE_URL` | the two APIs | Other addresses, for example a proxy of your own |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`voice-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the user's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances. Each one goes to Deepgram's `POST /v1/listen` as one WAV file (`Authorization: Token ...`, `model=nova-3`, `smart_format=true`, and `language` when it is set), which answers with the transcript.
3. **Asking the model.** The conversation (the last 20 messages) goes to `/chat/completions` with `stream: true` and a system prompt that asks for one to three short sentences without lists or markdown, since the text is spoken.
4. **Speaking.** `sentences()` joins the streamed text and gives back each complete sentence. Each one goes to ElevenLabs' `POST /v1/text-to-speech/<voice>/stream?output_format=pcm_24000` (`xi-api-key`, `model_id`), which sends raw 16-bit PCM at 24 kHz while it is being made, the rate the agent publishes. Every piece goes into an `rtc.AudioSource` as it arrives, so the voice starts before the sentence is complete; a sample split between two pieces is kept for the next one. When the user talks over the agent, it cancels the answer, which closes the streams to the model and to ElevenLabs, and drops the sound that was not sent yet (`AudioSource.clear()`). What was heard before the interruption is what goes into the conversation.
5. **Captions and state.** `rtc.send_transcript` carries the user's words and the answer as it grows; `rtc.send_agent_state` tells the page whether the agent is listening, thinking or speaking.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-deepgram-elevenlabs`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-deepgram-elevenlabs/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. A language model on your own machine must be reachable from the service.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Write the prompt for the ear.** Listen to the answers, not only read them: ask for short sentences and numbers written the way they are read. Put your own instructions in `AGENT_PROMPT`.
- **Choose the voice per user.** `ELEVENLABS_VOICE_ID` is one voice for the whole service. To let users pick, pass the voice ID with the room when the conversation starts and give it to `Speech.speak()`.
- **Measure the first word.** Measure the time from the end of an utterance to the first spoken word. Most of the wait comes from three places: the quiet that ends an utterance (`Utterances.END`, 0.7 seconds), the model's first sentence, and ElevenLabs' first piece of audio. Deepgram's streaming API (WebSocket) and ElevenLabs' WebSocket input give earlier text and audio than one request per utterance and per sentence; start with this version and measure.
- **Costs and limits.** Deepgram bills the seconds of audio sent, ElevenLabs the characters synthesised: after an interruption the agent stops asking for more speech. Both plans limit concurrent requests; set `MAX_CONVERSATIONS` to match.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Voice assistant`. What users say goes to Deepgram and the language model, and the answers to ElevenLabs.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the speech models and voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: Deepgram 401 ...` | Check `DEEPGRAM_API_KEY` |
| `no answer: ElevenLabs 401 ...` or `ElevenLabs 404 ...` | Check `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` |
| `no answer: 401 ...` or `404 ...` without a name | The language model: check `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `OPENAI_CHAT_MODEL` |
| `no answer: ... 429 ...` | A rate or concurrency limit of one of the services: lower `MAX_CONVERSATIONS` or raise the limit |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the Deepgram request (the WAV file, the key and the query), the ElevenLabs stream (the path, the PCM format, the key, and a sample split between two pieces), errors of both, the streamed answer of the language model, the cutting into sentences, two turns through the three made-up APIs (what is spoken, the pieces pushed into the track, the captions and the agent's state), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, Deepgram, ElevenLabs or a language model.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
