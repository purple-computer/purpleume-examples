# Voice agent with the OpenAI Agents SDK

A caller phones a small shop from a web page. A Python program joins the room as a participant, turns each utterance into text, and hands it to agents built with the [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/): a front desk with tools that look up orders and opening hours, and a billing agent that the front desk hands the caller to for invoices. The answer is spoken back sentence by sentence, and the page shows which agent has the caller. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Desk.reply()` in [`desk.py`](desk.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against the real OpenAI API: its tests and our call through purpleUMe used a made-up OpenAI-compatible server. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の OpenAI API での動作をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. The model and the speech requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent in the room: joins with `purpleume.rtc`, cuts what it hears into utterances, runs the agents and speaks each sentence of the answer; tells the page about hand-offs |
| [`desk.py`](desk.py) | The OpenAI Agents SDK part: the front desk and billing agents, their `@function_tool` tools, the hand-offs and `Runner.run` with the conversation so far |
| [`speech.py`](speech.py) | Speech to text and text to speech over the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each call, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and which agent is talking |
| [`test_agent.py`](test_agent.py) | Tests with a made-up OpenAI-compatible server that calls the tools and the hand-off |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions` (with tool calls), `/audio/transcriptions` and `/audio/speech`: OpenAI itself, or servers of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-openai-agents-sdk
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the key and the model names. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Call**. Ask "Where is order 1001?", then "What is on its invoice?": the second answer comes from the billing agent. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The model server, its key and the model the agents run on |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the model server and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...) |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Calls at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `desk-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A call.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`desk-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the caller's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions`.
3. **The agents.** `desk.py` builds two `Agent`s on `OpenAIChatCompletionsModel`, so `OPENAI_BASE_URL` can be any server with the OpenAI-style `/chat/completions`. The front desk has the tools `order_status` and `opening_hours` and a hand-off to Billing; Billing has `invoice` and a hand-off back. `Runner.run` runs the tools in this process and follows the hand-offs, and the whole run has a time limit of 30 seconds. The next turn starts with `result.last_agent` and `result.to_input_list()`, so a caller who was handed to Billing stays there. Tracing is off (`RunConfig(tracing_disabled=True)`), so the run is not sent to OpenAI's trace viewer.
4. **Speaking.** The final output is cut into sentences. Each one is synthesised and pushed into an `rtc.AudioSource` while the next one is made. When the caller talks over the agent, it cancels the run and drops the sound that was not sent yet (`AudioSource.clear()`).
5. **Messages to the page.** `rtc.send_agent_state` (topic `agent.state`) says `listening`, `thinking` or `speaking`; `rtc.send_transcript` (topic `transcript`) carries the caller's words and the answer; after a hand-off the agent sends `{"agent": "Billing"}` on the topic `agent.handoff`. The page trusts these messages only from the agent's identity.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-openai-agents-sdk`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-openai-agents-sdk/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session, and give the tools only what that caller may see (their own orders).
- **The tools are yours.** `ORDERS` in `desk.py` is made up. Replace the tools with calls to your systems, check their arguments (the model writes them), and keep tools that change something (refunds, cancellations) behind a confirmation.
- **Latency.** The caller waits for speech to text, one whole run (each tool call and hand-off is another request to the model) and the first sentence of speech. Keep the instructions short and measure with the model you deploy.
- **Tracing.** To look at runs in OpenAI's dashboard, set `tracing_disabled=False` in `Desk.reply`; the conversation then goes to OpenAI with the trace.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Shop assistant`. What callers say goes to the speech and model servers you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: Error code: 400 ...tools...` | The model or server does not take tool calls: use one that does |
| `no answer: Error code: 404 ...` | Check `OPENAI_BASE_URL` (up to and including `/v1`) and `OPENAI_CHAT_MODEL` |
| `no answer: Max turns (6) exceeded` | The model kept calling tools; make the instructions say when to answer |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret and a made-up OpenAI-compatible server on `127.0.0.1`: the settings, the cutting into utterances and sentences, two turns through the Agents SDK (a tool call at the front desk, then a hand-off to Billing and its tool, the `agent.handoff` message, the captions and the states), the next turn starting with Billing, an error of the server, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
