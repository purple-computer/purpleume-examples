# Voice agent with Claude

A shop assistant that customers talk to from a web page, with answers from Claude. A Python program joins the room as a participant, transcribes each utterance with a speech server, sends the conversation to the Anthropic Messages API with the official Python SDK (`anthropic`), and speaks the answer sentence by sentence while Claude is still writing it. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Claude.chat()` in [`claude.py`](claude.py).

**Status:** This example has not been tried with the real Anthropic API or a real speech server: the tests and a live call in a purpleUMe room used stand-ins that answer like those APIs. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Anthropic API と本物の音声サーバーでは確かめていません。テストと purpleUMe のルームでの実際の通話は、同じ形で答える偽物で確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. Claude is billed by Anthropic, and the speech server by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, streams Claude's answer and speaks each sentence, stops when the customer talks over it |
| [`claude.py`](claude.py) | `client.beta.messages.stream()` with a system prompt for spoken answers, low effort, and the server-side fallback; `sentences()` |
| [`speech.py`](speech.py) | Speech to text and text to speech with the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and the agent's state |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Anthropic API (server-sent events) and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **An Anthropic API key** from the [Claude Console](https://platform.claude.com/). The model is `claude-sonnet-5-5` unless you set `ANTHROPIC_MODEL`.
- **A speech server** with the OpenAI-style `/audio/transcriptions` and `/audio/speech`, for example [Speaches](https://github.com/speaches-ai/speaches) on your machine, or a hosted one.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-claude
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `ANTHROPIC_API_KEY` and the speech server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Ask when the shop opens. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `ANTHROPIC_API_KEY` | required | The key of the Anthropic API |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | The Claude model |
| `ANTHROPIC_BASE_URL` | the Anthropic API | Another address for the Messages API, such as a gateway of your own |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The speech server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...): sent to speech to text and to Claude |
| `AGENT_PROMPT` | empty | Instructions for Claude instead of the shop assistant's |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`claude-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the customer's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions` as a WAV file.
3. **Asking Claude.** The conversation (the last 20 messages, starting with the customer) goes to `client.beta.messages.stream()` with a system prompt that asks for one to three short sentences without lists or markdown, since the text is spoken. A spoken answer needs little reasoning, so the request sets `output_config={"effort": "low"}`, which makes the first words come sooner. `fallbacks="default"` (beta `server-side-fallback-2026-07-01`) lets the API answer with another model in the same request when the model declines; if the whole request is declined (`stop_reason == "refusal"`) and nothing was said, the agent says a short line instead of leaving the customer in silence.
4. **Speaking.** `sentences()` joins the text from `stream.text_stream` and gives back each complete sentence. Each one is synthesised with `/audio/speech` and pushed into an `rtc.AudioSource` while the next one is made. When the customer talks over the agent, it cancels the answer, which closes the stream to the Anthropic API, and drops the sound that was not sent yet (`AudioSource.clear()`). What was heard before the interruption is what goes into the conversation.
5. **Captions and state.** `rtc.send_transcript` carries the customer's words and the answer as it grows; `rtc.send_agent_state` tells the page whether the agent is listening, thinking or speaking.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-claude`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-claude/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. The speech server must be reachable from the service.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Write the prompt for the ear.** Listen to the answers, not only read them: ask for short sentences, numbers written the way they are read, and say what the assistant does when it cannot help. Put your shop's facts in `AGENT_PROMPT`.
- **Measure the first word.** Measure the time from the end of an utterance to the first spoken word. Try `ANTHROPIC_MODEL` and the effort on your own questions; most of the rest of the wait is the speech server.
- **Rate limits.** Each turn is one request to the Anthropic API. Set `MAX_CONVERSATIONS` to what the rate limits of your key carry.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Shop assistant`. What customers say goes to the speech server and to Anthropic.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the speech models and voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: ... 401 ...` | Check `ANTHROPIC_API_KEY` |
| `no answer: ... 404 ...` or `not_found_error` | Check `ANTHROPIC_MODEL` |
| `no answer: ... 429 ...` | The key's rate limit: lower `MAX_CONVERSATIONS` or raise the limit |
| `no answer: ...` with `/audio/...` in it | The speech server: check `OPENAI_BASE_URL`, the models and the voice |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the streamed answer from a made-up Anthropic API that sends the same server-sent events as the real one (the request's model, system prompt, effort, fallback and key), a declined answer, the cutting into sentences, two turns through the made-up speech server and API (what is spoken, the captions and the agent's state), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, Anthropic or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
