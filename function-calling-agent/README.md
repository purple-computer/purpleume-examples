# Voice agent that calls your functions

A customer calls a furniture shop from a web page and asks where an order is, or books a delivery appointment. A Python program in the call listens, lets a language model choose one of your functions (`lookup_order`, `list_slots`, `book_slot`, `confirm_booking`, `transfer_to_person`), runs it in your code for the customer the server signed in, speaks the answer and shows a card with the result on the page. A booking happens only after the customer says yes in a later turn. The recipe is `Agent.respond()` in [`agent.py`](agent.py) and the functions in [`shop.py`](shop.py).

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. The speech and language models are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, runs the model's function calls (`respond()`), speaks the answer, sends result cards and hands off to a person |
| [`shop.py`](shop.py) | The functions as the model sees them (`TOOLS`) and as your code runs them, with made-up orders and slots; the customer is bound by the server |
| [`llm.py`](llm.py) | Speech to text, a chat completion with `tools` and text to speech over the OpenAI-style API |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each call, signs the tokens and starts an agent there with the customer's id; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions, the result cards and the hand-off |
| [`test_agent.py`](test_agent.py) | Tests with a made-up model and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` with tools (function calling) and `/audio/speech`: a hosted one, or one on your own machine, such as vLLM with a model that supports tools next to a speech server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/function-calling-agent
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and the model server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Call**. Ask "Where is my order A-1001?", then "Can you book a delivery appointment on December tenth?". The agent proposes a slot and waits; say yes, and the card changes from **Proposed** to **Booked**. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `MAX_CALLS` | `4` | Calls at the same time; more are refused until one ends |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The model server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text, the answer (one that supports tools) and text to speech, and the voice |
| `AGENT_LANGUAGE`, `AGENT_PROMPT` | empty | The language that is spoken (`en`, `ja`, ...) and instructions for the model instead of the shop's |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

## How it works

1. **The customer comes from the server.** The page posts the passcode to `POST /api/token`. The passcode stands in for your sign-in; the server takes the customer (`cus_1001` of the made-up shop) from that sign-in, never from the request. It picks a room (`support-...`), an identity (`customer-1001-...`), signs the token and starts an agent with the customer's id. Both tokens make the room voice-only (`max_resolution="audio"`). The page may publish a microphone and subscribe, but not send messages, so every card and caption comes from the agent.
2. **The functions the model sees.** `TOOLS` in `shop.py` declares five functions with strict parameter schemas (`additionalProperties: false`). None has a customer id: the model cannot ask about another account. `Functions` is created per call with the customer the server gave it.
3. **One utterance.** The agent transcribes it and calls `respond()`: the conversation goes to `/chat/completions` with the tools. When the model answers with `tool_calls`, each call runs in `Functions.call()`, its result goes back as a `tool` message, and the model is asked again, at most four rounds. The arguments are treated as user input: order numbers and slot ids are checked against a pattern, and another customer's order is reported like a missing one. Every call is written as one JSON line (room, customer, function, arguments, result) for review.
4. **A yes before any change.** `book_slot` only proposes: it remembers the slot and the turn, and tells the model to read it back. `confirm_booking` books only a slot proposed in an earlier turn, so the model cannot propose and confirm in one breath; it is refused with `not_confirmed` and the model has to ask.
5. **Cards and captions.** The results of `lookup_order`, `list_slots`, `book_slot` and `confirm_booking` go to the page as messages on the topic `result`; the page shows the order's status or the proposed and booked slot while the agent says it. What was said goes as captions with `rtc.send_transcript`, and the agent's state with `rtc.send_agent_state`.
6. **A person takes over.** When the customer asks for one (`transfer_to_person`), or the same function fails twice in a row, the agent says that a member of staff is joining, sends a message on the topic `handoff` and stops answering. Notify your staff from there.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `function-calling-agent`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `function-calling-agent/render.yaml`. It asks for the same values.

Run one instance: the agents and the made-up shop live in the server's process.

## Before you go live

- **Sign-in.** Replace the passcode with your sign-in and `DEMO_CUSTOMER` in `server.py` with the signed-in user's id. Keep passing it from the server to the agent, as `Functions(shop, customer_id)` does.
- **Your API instead of `Shop`.** Make each function a call to your own API with the customer's id from the server, and keep the checks: types and ranges of the arguments, and that the order or slot belongs to that customer. Return short, structured results; the model reads them aloud.
- **Hand-off.** On `handoff`, notify your staff (a queue, a chat message) with the room name, and mint a token for the member of staff for that room. The agent can leave when that person joins: watch for `rtc.ParticipantJoined` with their identity.
- **Dates and numbers.** Voice makes them fragile: the customer says the fifth and the model hears the fifteenth. Reading the value back before any change, with the card on screen, catches most of these before they reach your data.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Shop assistant`. What customers say goes to the model server you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: ...` with 400 from `/chat/completions` | The model or the server does not support `tools`; on vLLM, start it with tool calling enabled for the model |
| The agent answers without calling a function | Use a model that supports tools, and keep the function descriptions in `TOOLS` clear |
| The card stays at **Proposed** | The yes has to come in its own utterance after the proposal |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the functions (no customer id in any schema, another customer's order, bad ids, taken slots, a confirmation in the same turn), the history that always starts at a user message, and whole turns with a made-up model: an order lookup with its card, a booking confirmed in the next turn, a confirmation in the same turn that is refused, two failures that hand off, a request for a person, and arguments that are not JSON. It also tests the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or a model server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
