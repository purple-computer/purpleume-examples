# AI support agent that hands over to a person in the same room

A customer presses **Call** and an AI agent written in Python answers at once in a purpleUMe room, from your help articles. When the model calls its `escalate` tool, when the customer asks for a person (in words or with the **Talk to a person** button), when the topic is one for a person (refunds, cancellations), or when the AI has failed to answer twice, the call goes to the staff queue with the transcript so far. A staff member presses **Take the call** and joins the same room: the customer is not moved anywhere. The AI stops talking the moment the staff member joins, stays in the room to caption the customer, and writes the ticket when the customer leaves. The recipe is `SupportAgent.hand_over()`, `on_event()` and `on_message()` in [`support_agent.py`](support_agent.py).

**Status:** This example has not been tried with a real speech or language model API: the tests and a live call in a purpleUMe room used a made-up server that answers like the OpenAI-style API, tool calls included. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の音声認識・言語モデル・音声合成の API では確かめていません。テストと purpleUMe のルームでの実際の通話は、OpenAI 形式の API（ツール呼び出しを含む）と同じ形で答える偽物のサーバーで確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**A call with the AI is two participants in an audio-only room: $0.03 an hour,** and $0.045 an hour while a person from your team is in it too. On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 hours of calls with the AI a month during the beta. The speech and language model server is billed by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`support_agent.py`](support_agent.py) | The AI agent: joins with `purpleume.rtc`, answers each turn from the help articles with the `escalate` tool available, checks the rules for a person in code, hands the call over, goes quiet when a `staff-...` participant joins, captions both sides, and writes the ticket |
| [`server.py`](server.py) | Serves the pages, checks the passcodes, starts an AI agent in each call, keeps the staff queue, and mints a staff token for the same room on **Take the call**; `GET /healthz` |
| [`help.json`](help.json) | The help articles the AI answers from |
| [`llm.py`](llm.py) | Speech to text, chat completions with tools and text to speech over the OpenAI-style HTTP API |
| [`voice.py`](voice.py) | Cuts the customer's sound into turns by loudness, and sends a message again while messages are not open yet |
| [`public/app.js`](public/app.js) | The customer's page: joins with `@purpleume/rtc`, shows who they are talking to and the captions, **Talk to a person** |
| [`public/staff.js`](public/staff.js) | The staff console (`/staff`): the queue with the reason, the summary and the transcript, **Take the call**, and the live captions |
| [`test_support_agent.py`](test_support_agent.py) | Tests with a made-up speech and language model server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` with tool calls, and `/audio/speech`: a hosted one, or one on your own machine.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-support-handoff
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, `ROOM_PASSCODE` and `STAFF_PASSCODE` (at least 12 characters each), and the speech and language model server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000/staff, type the staff passcode and your name. In another window (a private one, or another browser), open http://localhost:3000, type the customers' passcode and click **Call**. Ask the AI something from [`help.json`](help.json), then ask for a person or click **Talk to a person**. Click **Take the call** in the console. Use headphones.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE`, `STAFF_PASSCODE` | required | At least 12 characters each; they stand in for your sign-in |
| `OPENAI_BASE_URL` | required | The address of the API, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | empty | The key of that server. Leave it empty for a server that needs none |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text, the conversation (with tool calls) and text to speech, and the voice |
| `HELP_ARTICLES_FILE` | `help.json` | The articles, a JSON list of `{"title", "text"}` |
| `TICKETS_FILE` | `tickets.jsonl` (`/data/tickets.jsonl` in the container) | Where the ticket of each call is appended |
| `MAX_CONVERSATIONS` | `4` | Calls at the same time; more customers are told that every line is busy |
| `ROOM_PREFIX` | `support-` | The start of every room name |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the pages |

`python support_agent.py <room> <customer identity>` runs the AI agent on its own with the same `.env`: it answers and shows in the log when it would escalate, with no queue.

## How it works

1. **The call.** **Call** posts the passcode to `POST /api/call`. The server picks a room (`support-...`) and an identity for the customer (`customer-...`), signs the customer's token and starts the AI agent there. Every token here is for a voice-only room (`max_resolution="audio"`). The customer may publish a microphone, subscribe and send messages; the page says that it is talking to the AI assistant.
2. **The AI answers.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)`, listens only to the customer's identity, and greets them when their microphone arrives. Each turn is transcribed and sent to `/chat/completions` with the help articles in the prompt and one tool, `escalate(reason, summary)`. Both sides are sent as captions on the `transcript` topic.
3. **When a person is needed.** Before the model is asked, the code checks the customer's words: asking for a person, or a topic on the list (refund, cancellation, complaint), escalates whatever the model would say. The model escalates with the tool when the articles do not cover the question; two failed requests to the model escalate too. The page's **Talk to a person** sends a message on `support.human` addressed to the AI agent only, and the agent accepts it only from the customer.
4. **The queue.** `hand_over()` gives the server the room, the reason, the model's summary and the transcript, sends `support.state` `waiting` to the page and tells the customer a person is coming. The staff console posts its passcode to `POST /api/staff/queue` every three seconds and shows the calls with their reason, summary, transcript and waiting time.
5. **Taking the call.** **Take the call** posts to `POST /api/staff/take`. The server marks the call as taken (a second **Take** gets `409`) and mints a token for that same room with a `staff-...` identity and the staff member's name. Only the server mints `staff-...` identities, and only here.
6. **The AI goes quiet.** When a participant whose identity starts with `staff-` joins, the agent cancels what it was saying, clears the sound it had queued, and sends `support.state` `human` with the name; the page shows who the customer is talking to now. From then on the agent only captions the customer, and the staff console shows the captions.
7. **The ticket.** Ten seconds after the customer has left, the agent appends the ticket to `TICKETS_FILE` (room, customer, the last state, the staff member, the reason, the summary and the transcript) and leaves; the room ends with its last participant.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-support-handoff`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-support-handoff/render.yaml`. It asks for the same values.

Run one instance: the AI agents and the queue live in the server's process. The tickets are written inside the container; attach a volume at `/data` to keep them, or write them to your database.

## Before you go live

- **Sign-in.** The passcodes stand in for your sign-in. In your application, check who the customer and the staff member are, keep the queue in your database, and give the AI the customer's account through your own tools.
- **In the room for real.** The AI goes quiet when the staff member's participant joins the room, not when the token is minted. To record it on your server as well, use `participant.joined` from a [webhook](https://purpleume.com/docs/webhooks/), and `room.finished` to close the ticket when the call ends.
- **Nobody free.** Decide what happens when no one takes the call. Here the customer waits on the line while the AI only captions; offer a callback or create a ticket after a few minutes.
- **The rules in code.** `ASKS_FOR_PERSON` and `FOR_A_PERSON` in [`support_agent.py`](support_agent.py) are English and Japanese word lists. Write the topics your team must handle, in your customers' languages.
- **Test your model.** The chat model must support tool calls in the OpenAI style. Try the prompt and your articles with the model you deploy: some models answer beyond the articles instead of escalating.
- **Tell people that an AI listens.** The page says when the customer is talking to the AI assistant, and the agent is listed with the name `AI assistant`. What customers say goes to the speech and language model server you configured, also after a person has joined, for the captions.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | The customers' page and the staff console have different passcodes |
| `... is not a list of {title, text}` | Fix the JSON of `HELP_ARTICLES_FILE` |
| `Every line is busy` | `MAX_CONVERSATIONS` calls are going on; raise it or wait for one to end |
| `no answer: ...` in the log | The speech or language model server refused a request: check `OPENAI_BASE_URL`, the key and the model names. After two failures the call goes to the queue |
| The AI answers everything and never escalates | The model does not call tools: use a chat model that supports them. Asking for a person still escalates, in code |
| **Take the call** says `Somebody has taken it` | Another staff member took the call first |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: an answer from the articles, the model's `escalate` call, the rules in code (asking for a person, a topic for a person), two failures, the button accepted only from the customer, a staff member joining (the AI goes quiet and keeps captioning), the tool's arguments, the queue and taking a call once, the grants of the tokens, the passcodes and the settings, and the HTTP answers. No request goes to purpleUMe or a model server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [webhooks](https://purpleume.com/docs/webhooks/).
