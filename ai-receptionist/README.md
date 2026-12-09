# AI receptionist that routes callers to the right room

A caller presses **Call** and lands in a short lobby room, where a Python program greets them as the receptionist, asks what the call is about and, once it knows, asks your server to route the call. The server decides: it checks which teams are open now, picks another team when needed, and mints the caller's token for that team's room. The receptionist hands the room and the token to the caller in a message addressed to them only; the caller's page leaves the lobby and joins the team's room, and a person picks up from the staff console, where the receptionist's one-line reason is waiting. The recipe is `Receptionist.route()` in [`receptionist.py`](receptionist.py) and `Desk.route()` in [`server.py`](server.py).

**Status:** This example has not been tried with a real speech or language model API: the tests and a live call in a purpleUMe room used a made-up server that answers like the OpenAI-style API, tool calls included. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の音声認識・言語モデル・音声合成の API では確かめていません。テストと purpleUMe のルームでの実際の通話は、OpenAI 形式の API（ツール呼び出しを含む）と同じ形で答える偽物のサーバーで確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**A call is two participants in an audio-only room: $0.03 an hour,** first the caller and the receptionist in the lobby, then the caller and a person from the team. On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. The speech and language model server is billed by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`receptionist.py`](receptionist.py) | The receptionist: joins the lobby with `purpleume.rtc`, greets the caller, sends each turn to the model with the `route_call` tool, asks the server for a route and hands it to the caller on `reception.route`, or offers the message form on `reception.closed` |
| [`server.py`](server.py) | Serves the pages, checks the passcodes, starts a receptionist in each lobby, decides the route (`Desk.route()`: opening hours, the team's room, the caller's token), keeps the staff queue and mints a staff token on **Pick up**; `GET /healthz` |
| [`llm.py`](llm.py) | Speech to text, chat completions with tools and text to speech over the OpenAI-style HTTP API |
| [`voice.py`](voice.py) | Cuts the caller's sound into turns by loudness, and sends a message again while messages are not open yet |
| [`public/app.js`](public/app.js) | The caller's page: joins the lobby with `@purpleume/rtc`, shows the captions, moves to the team's room with the token from the receptionist, or shows the message form |
| [`public/staff.js`](public/staff.js) | The staff console (`/staff`): the queue with team, reason and waiting time, **Pick up**, the call, and the messages left |
| [`test_receptionist.py`](test_receptionist.py) | Tests with a made-up speech and language model server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` with tool calls, and `/audio/speech`: a hosted one, or one on your own machine.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-receptionist
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, `ROOM_PASSCODE` and `STAFF_PASSCODE` (at least 12 characters each), and the speech and language model server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000/staff, type the staff passcode and your name. In another window (a private one, or another browser), open http://localhost:3000, type the callers' passcode and click **Call**. Tell the receptionist what you need. When the caller's page says it is waiting for the team, click **Pick up** in the console. Use headphones.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE`, `STAFF_PASSCODE` | required | At least 12 characters each; they stand in for your sign-in |
| `OPENAI_BASE_URL` | required | The address of the API, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | empty | The key of that server. Leave it empty for a server that needs none |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text, the conversation (with tool calls) and text to speech, and the voice |
| `TEAM_HOURS` | every team always open | When each team takes calls, `sales:9-17,support:0-24,billing:9-17`, hours in UTC |
| `MAX_CONVERSATIONS` | `4` | Lobbies at the same time; more callers are refused until one ends |
| `ROOM_PREFIX` | empty | The start of every room name |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the pages |

`python receptionist.py <lobby room> <caller identity>` runs a receptionist on its own with the same `.env`: it shows which team the model chose in the log, and routes nowhere.

## How it works

1. **The lobby.** **Call** posts the passcode to `POST /api/call`. The server picks a lobby room (`lobby-...`) and an identity for the caller (`caller-...`), signs a lobby token and starts a receptionist there. Every token here is for a voice-only room (`max_resolution="audio"`). The caller may publish a microphone and subscribe, but not send messages; receiving the receptionist's messages needs no grant.
2. **The conversation.** The receptionist joins with `rtc.connect(token, subscribe="audio", messages=True)`, listens only to the caller's identity, and greets them when their microphone arrives. Each turn is transcribed and sent to `/chat/completions` with the prompt and one tool, `route_call(team, reason)`, where `team` is `sales`, `support`, `billing` or `human`. The prompt asks the model to find out what the call is about in one or two questions, and to choose `human` when the caller asks for a person or it cannot tell. After four turns without a route, the receptionist routes to `human` itself, so nobody is stuck with an agent that misunderstood them.
3. **The server decides.** `route_call()` checks the tool's arguments, and the receptionist calls the router the server gave it. `Desk.route()` looks at `TEAM_HOURS`: a closed team, or `human`, goes to the first team that is open now. It picks the team's room name (`support-...`), puts the call in the staff queue with the reason, and mints the caller's token for that room. The lobby token never grants access to a team's room, and the token for it is minted only now.
4. **Moving the caller.** The receptionist says where it is putting the caller through and sends `{"team", "room", "token"}` on `reception.route` with `to=[caller]`, so nobody else receives the token. The page accepts it only from the receptionist's identity, disconnects from the lobby and connects to the team's room with that token. Its `getToken` asks the server for a new token for the room the caller is in now, and the server gives one only for the lobby or the routed room of that caller.
5. **Picking up.** The staff console posts its passcode to `POST /api/staff/queue` every three seconds and shows the calls with their reason and waiting time. **Pick up** posts to `POST /api/staff/pickup`; the server marks the call as taken (a second **Pick up** gets `409`) and mints a token for that call's room with a `staff-...` identity and the staff member's name. The caller's page shows the name when that participant joins.
6. **Leaving the lobby.** Ten seconds after the caller has left the lobby, the receptionist leaves too, and the lobby room ends with its last participant.
7. **No team open.** When `Desk.route()` finds no open team, the receptionist says so and sends `reception.closed` to the caller; the page shows a form, and `POST /api/message` adds the message to the list on the staff console.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-receptionist`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-receptionist/render.yaml`. It asks for the same values.

Run one instance: the receptionists and the queue live in the server's process.

## Before you go live

- **Sign-in.** The passcodes stand in for your sign-in. In your application, check who the caller and the staff member are, keep the queue in your database, and give each staff member the teams they work for.
- **Picked up for real.** **Pick up** marks a call as taken when the token is minted. To know that the person is in the room, record `participant.joined` from a [webhook](https://purpleume.com/docs/webhooks/) for the team's room.
- **Opening hours.** `TEAM_HOURS` is in UTC and has no holidays. Use your own calendar in `Desk.route()`, and the length of each queue to send callers to the team that answers soonest.
- **Keep it short.** Let callers ask for a person at any time; the prompt sends them to `human`, and four turns are the limit.
- **Test your model.** The chat model must support tool calls in the OpenAI style. Try the prompt with the model you deploy: some models ask too many questions before they route, or route on the first sentence.
- **Tell people that an agent listens.** The receptionist is listed like any participant, with the name `Receptionist`. What callers say to it goes to the speech and language model server you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | The callers' page and the staff console have different passcodes |
| `TEAM_HOURS is a list like ...` | Write each team as `team:from-until`, with whole hours from 0 to 24 |
| The receptionist keeps asking and never routes | The model does not call tools: use a chat model that supports them. After four turns it routes to `human` anyway |
| `no answer: ...` in the log | The speech or language model server refused a request: check `OPENAI_BASE_URL`, the key and the model names |
| The caller is told that no team is available | No team is open at this hour (UTC) in `TEAM_HOURS` |
| **Pick up** says `Somebody has picked it up` | Another staff member took the call first |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the checks of the tool's arguments, the opening hours, a conversation through a made-up server (a question, then a route handed to the caller only), no team open, routing to a person after four turns, the server's decision (a closed team, `human`, nothing open), the grants of the tokens, the queue, picking up once, renewing the caller's token, the passcodes of both pages, and the HTTP answers. No request goes to purpleUMe or a model server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [webhooks](https://purpleume.com/docs/webhooks/).
