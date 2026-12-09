# Voice agent with the Gemini API

A travel assistant that customers talk to from a web page, with answers from a Gemini model. A Python program joins the room as a participant, transcribes each utterance with a speech server, sends the conversation to the Gemini API (`streamGenerateContent` with server-sent events, over plain HTTP), and speaks the answer sentence by sentence while Gemini is still writing it. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Gemini.chat()` in [`gemini.py`](gemini.py).

**Status:** This example has not been tried with the real Gemini API or a real speech server: the tests and a live call in a purpleUMe room used stand-ins that answer like those APIs. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Gemini API と本物の音声サーバーでは確かめていません。テストと purpleUMe のルームでの実際の通話は、同じ形で答える偽物で確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. The Gemini API is billed by Google, and the speech server by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, streams Gemini's answer and speaks each sentence, stops when the customer talks over it |
| [`gemini.py`](gemini.py) | `POST models/<model>:streamGenerateContent?alt=sse` with a system instruction for spoken answers; a spoken line when the answer is blocked; `sentences()` |
| [`speech.py`](speech.py) | Speech to text and text to speech with the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and the agent's state |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Gemini API (server-sent events) and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **A Gemini API key** from [Google AI Studio](https://aistudio.google.com/). The model is `gemini-flash-latest` unless you set `GEMINI_MODEL`.
- **A speech server** with the OpenAI-style `/audio/transcriptions` and `/audio/speech`, for example [Speaches](https://github.com/speaches-ai/speaches) on your machine, or a hosted one.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-gemini
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `GEMINI_API_KEY` and the speech server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Ask about a trip. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `GEMINI_API_KEY` | required | The key of the Gemini API |
| `GEMINI_MODEL` | `gemini-flash-latest` | The Gemini model |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta` | Another address for the Gemini API |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The speech server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...): sent to speech to text and to Gemini |
| `AGENT_PROMPT` | empty | Instructions for Gemini instead of the travel assistant's |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`gemini-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the customer's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions` as a WAV file.
3. **Asking Gemini.** The conversation (the last 20 messages) goes to `POST models/<model>:streamGenerateContent?alt=sse` as `contents` with the roles `user` and `model`, and a `systemInstruction` that asks for one to three short sentences without lists or markdown, since the text is spoken. The key travels in the `x-goog-api-key` header, never in the URL. Each server-sent event carries the next piece of text in `candidates[0].content.parts`; parts marked `thought` are never spoken. Gemini applies its safety settings to each answer: a blocked answer arrives with `promptFeedback.blockReason` or a `finishReason` such as `SAFETY` and no text, and then the agent says a short line instead of leaving the customer in silence.
4. **Speaking.** `sentences()` joins the streamed text and gives back each complete sentence. Each one is synthesised with `/audio/speech` and pushed into an `rtc.AudioSource` while the next one is made. When the customer talks over the agent, it cancels the answer, which closes the stream to the Gemini API, and drops the sound that was not sent yet (`AudioSource.clear()`). What was heard before the interruption is what goes into the conversation.
5. **Captions and state.** `rtc.send_transcript` carries the customer's words and the answer as it grows; `rtc.send_agent_state` tells the page whether the agent is listening, thinking or speaking.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-gemini`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-gemini/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. The speech server must be reachable from the service.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Write the prompt for the ear.** Listen to the answers, not only read them: ask for short sentences, numbers written the way they are read, and say what the assistant does when it cannot help. Put your agency's facts in `AGENT_PROMPT`.
- **Measure the first word.** Measure the time from the end of an utterance to the first spoken word. Newer Flash models think before they answer; try models and their thinking settings (`generationConfig.thinkingConfig` in `Gemini.request()`) on your own questions. Most of the rest of the wait is the speech server.
- **Rate limits.** Each turn is one request to the Gemini API, and the free tier has low per-minute limits. Set `MAX_CONVERSATIONS` to what the limits of your key carry.
- **Safety settings.** Check that the default safety settings fit your use; a blocked answer gives the customer the short line in `BLOCKED`.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Travel assistant`. What customers say goes to the speech server and to Google.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the speech models and voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: 400 ...API key not valid...` or `403 ...` | Check `GEMINI_API_KEY` |
| `no answer: 404 ...` | Check `GEMINI_MODEL` |
| `no answer: ... 429 ...` | The key's rate limit: lower `MAX_CONVERSATIONS` or raise the limit |
| `no answer: ...` with `/audio/...` in it | The speech server: check `OPENAI_BASE_URL`, the models and the voice |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the streamed answer from a made-up Gemini API that sends the same server-sent events as the real one (the path, the key in the header, the system instruction, the roles, and thought parts left out), blocked answers, an error, the cutting into sentences, two turns through the made-up speech server and API (what is spoken, the captions and the agent's state), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, Google or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
