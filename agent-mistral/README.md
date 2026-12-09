# Voice agent with Mistral

A hair salon's booking assistant that clients talk to from a web page, mostly in French. A Python program joins the room as a participant, transcribes each utterance with Mistral's Voxtral model, streams the answer from Mistral's chat completions API with today's date in every request, and speaks it sentence by sentence with a French voice. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Mistral.chat()` in [`mistral.py`](mistral.py).

**Status:** This example has not been tried with the real Mistral API or a real speech server: the tests and a live call in a purpleUMe room used stand-ins that answer like those APIs. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Mistral の API と本物の音声サーバーでは確かめていません。テストと purpleUMe のルームでの実際の通話は、同じ形で答える偽物で確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. Mistral is billed by Mistral, and the speech server by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, streams Mistral's answer and speaks each sentence, stops when the client talks over it |
| [`mistral.py`](mistral.py) | `POST /v1/chat/completions` with `stream: true`, a French system prompt for a salon and the date of the day; `sentences()` |
| [`speech.py`](speech.py) | Speech to text with Mistral's `/v1/audio/transcriptions` (Voxtral), and text to speech with the OpenAI-style `/audio/speech` of a speech server |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and the agent's state |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Mistral API (server-sent events, transcription) and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **A Mistral API key** from [Mistral's console](https://console.mistral.ai/). `.env.example` uses `mistral-small-latest` for the answers and `voxtral-mini-latest` for speech to text.
- **A speech server** with the OpenAI-style `/audio/speech` and a French voice, for example [Speaches](https://github.com/speaches-ai/speaches) on your machine with Kokoro's `ff_siwis`, or a hosted one.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-mistral
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `OPENAI_API_KEY` (the Mistral key) and the speech server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Ask for an appointment, in French or in English. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required | Mistral's API (`https://api.mistral.ai/v1`) and the key |
| `OPENAI_CHAT_MODEL`, `OPENAI_STT_MODEL` | required | The chat model and the Voxtral model |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | `OPENAI_BASE_URL` and its key | The text-to-speech server and its key |
| `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The text-to-speech model and the voice |
| `AGENT_LANGUAGE` | empty (`fr` in `.env.example`) | The language that is spoken, sent to speech to text; empty lets Voxtral detect it |
| `AGENT_PROMPT` | empty | Instructions for the model instead of the salon assistant's (the date is added to them) |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`mistral-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the client's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to Mistral's `/v1/audio/transcriptions` as a WAV file with `model` and `language`. With `AGENT_LANGUAGE=fr` everything is transcribed as French; leave it empty so that Voxtral detects the language when clients also speak English.
3. **Asking Mistral.** The conversation (the last 20 messages) goes to `/v1/chat/completions` with `stream: true` and a system prompt in French: a salon assistant who answers in one to three short sentences, in English when the client speaks English, without lists or markdown, and who repeats the day and time before noting an appointment. Every request ends the system prompt with the date and time of the machine (`Nous sommes le 2026-12-08 10:00 (Tuesday, UTC+0100).`), so that "mardi prochain" means a real day.
4. **Speaking.** `sentences()` joins the streamed text and gives back each complete sentence. Each one is synthesised with `/audio/speech` and pushed into an `rtc.AudioSource` while the next one is made. When the client talks over the agent, it cancels the answer, which closes the stream to Mistral, and drops the sound that was not sent yet (`AudioSource.clear()`). What was heard before the interruption is what goes into the conversation.
5. **Captions and state.** `rtc.send_transcript` carries the client's words, with `language` from `AGENT_LANGUAGE`, and the answer as it grows; `rtc.send_agent_state` tells the page whether the agent is listening, thinking or speaking.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-mistral`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-mistral/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. The speech server must be reachable from the service.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Your salon and your calendar.** Put the services, their durations and the opening hours in `AGENT_PROMPT`. The agent does not book anything: connect your calendar in your own code (for example with Mistral's function calling) and read the booking back before saving it.
- **Time zone.** The date comes from the clock of the machine. Containers often run in UTC: set `TZ` (for example `Europe/Paris`) on the service, or change `today()` to your salon's time zone.
- **Measure the first word.** Measure the time from the end of an utterance to the first spoken word. Try a small and a larger Mistral model on your own conversations; most of the rest of the wait is the speech server.
- **Rate limits.** Each turn is two requests to Mistral (Voxtral and the chat model). Set `MAX_CONVERSATIONS` to what the limits of your workspace carry.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Salon assistant`. What clients say goes to Mistral, and the answers go to the speech server. If your clients expect their data to stay in Europe, check where your Mistral workspace processes requests; the call itself goes through purpleUMe in Fremont, California.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the speech models and voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: 401 ...` | Check `OPENAI_API_KEY` (the Mistral key) |
| `no answer: 400 ...` or `404 ...` naming a model | Check `OPENAI_CHAT_MODEL` and `OPENAI_STT_MODEL` |
| `no answer: 429 ...` | The rate limit of the workspace: lower `MAX_CONVERSATIONS` |
| Dates one day off | Set `TZ` on the service (see Before you go live) |
| `no answer: ...` with `/audio/speech` in it | The text-to-speech server: check `SPEECH_BASE_URL`, `SPEECH_API_KEY`, `OPENAI_TTS_MODEL` and `OPENAI_TTS_VOICE` |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the streamed answer from a made-up Mistral API (the path, the key, the model, and the date at the end of the system prompt), an error, which key goes to which server, the cutting into sentences, two turns through the made-up speech server and API (what is spoken, the captions and the agent's state), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, Mistral or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
