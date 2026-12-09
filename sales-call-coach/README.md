# Sales call coach: hints only the salesperson sees

A salesperson starts a video call from a web page and sends the invite link to a customer. A Python program, the coach, joins the same room as a third participant. It listens to both microphones, turns each utterance into text, and after each thing the customer says asks a model whether one short hint would help: a question to ask, how to answer an objection, or the next step. Hints and the running transcript go to the salesperson alone with `room.send_message(..., to=[seller])`; the customer's app never receives them. The recipe is `Coach._hint()` in [`coach.py`](coach.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against the real OpenAI API or another real speech-to-text or chat model: its tests and our call through purpleUMe used a made-up OpenAI-compatible server, so the quality of real hints is not something we have looked at. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の OpenAI API や実際の文字起こし・チャットのモデルでの動作をまだ確かめていません。テストと purpleUMe での通話の確認には OpenAI 互換の偽のサーバーを使ったので、実際のヒントの質は見ていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is three participants at 720p (salesperson, customer, coach): $0.216 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 460 call-hours a month during the beta. The speech-to-text and model requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`coach.py`](coach.py) | The coach in the room: joins with `purpleume.rtc`, publishes nothing, cuts each microphone into utterances, transcribes them with `/audio/transcriptions`, asks `/chat/completions` for a hint as JSON and sends hints and transcript to the salesperson's identity only |
| [`server.py`](server.py) | Serves the page, checks the salesperson's passcode, picks a room for each call, starts a coach there, hands out the invite code and signs the tokens; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes camera and microphone, shows the video and, on the salesperson's page, the hints and the transcript |
| [`test_coach.py`](test_coach.py) | Tests with a made-up OpenAI-compatible server and a made-up room that records whom each message is for |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions` and `/chat/completions`: OpenAI itself, or a server of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/sales-call-coach
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `SELLER_PASSCODE` of at least 12 characters, the key and the two model names. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start a call**. Copy the invite link from the page and open it in another browser or on another device: that is the customer. When the customer says something like "it is too expensive for us", a hint appears under **Coach** on the salesperson's page only. Use headphones, so that each microphone hears one person.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `SELLER_PASSCODE` | required | At least 12 characters; stands in for the salesperson's sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The model server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | required | The speech-to-text model and the model that writes the hints |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...) |
| `COACH_PROMPT` | built in | Instructions for the model; they must ask for `{"hint": ..., "kind": ...}` |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CALLS` | `4` | Coached calls at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `coach-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the coach into a room of your own application instead, run `python coach.py <room> <salesperson's identity>` with the same `.env`.

## How it works

1. **A call.** The salesperson's page posts the passcode to `POST /api/calls`. The server picks a room (`coach-...`), an identity for the salesperson (`seller-...`) and a random invite code, starts a coach in that room and returns the salesperson's token with the invite code. The page shows the invite link as `/#invite=<code>`; the code sits after `#`, which the browser does not send to any server.
2. **The customer.** The invite link's page posts the code to `POST /api/join` and gets a token for the same room as `customer-...`. It never learns the coach's identity or the invite code of another call.
3. **Tokens.** All three tokens carry `max_resolution="720p"`, the same in the whole room. The salesperson and the customer may publish camera and microphone and subscribe, but not send messages, so every hint on the page comes from the coach. The coach may subscribe and send messages, and publish nothing.
4. **Listening.** The coach joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads each microphone as 16-bit PCM at 16 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions`. The identity tells who spoke: `seller-...` is the salesperson, anyone else the customer.
5. **Hints.** After each customer utterance, the last 30 lines of the call go to `/chat/completions` with instructions that ask for `{"hint": "...", "kind": "question" | "objection" | "next_step"}` or an empty hint. One request runs at a time; words that arrive meanwhile ask once more after it.
6. **Only to the salesperson.** The coach sends the hint on the topic `coach.hint` and each line of the transcript with `rtc.send_transcript`, both with `to=[seller]`. purpleUMe delivers them to that identity only. The first send of a call can fail with `not_connected` while the message connection is still opening, so the coach tries it twice more. The salesperson's page shows these messages only when they come from the coach's identity.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `sales-call-coach`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `sales-call-coach/render.yaml`. It asks for the same values.

Run one instance: the coaches and the invite codes live in the server's process.

## Before you go live

- **Sign-in.** `SELLER_PASSCODE` stands in for your sign-in. In your application, check that the salesperson is signed in, take the identity from the session and limit how many calls one person may start.
- **Tell the customer.** The coach is listed in the room like any participant, with the name `Coach`, and what both people say goes to the speech and model servers you configured. Recording and analysing a call can need the consent of everyone on it; check the rules where you and your customers are.
- **Invite codes.** An invite code is valid while its call runs, and anyone who has it can join as a customer. For calls with a known customer, send the link to that person only, or issue one code per person.
- **The hints.** The model sees only the transcript, so it can suggest things your company does not offer. Put your products, prices and the answers you allow into `COACH_PROMPT`.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `SELLER_PASSCODE` of the server |
| `This invitation is not valid, or the call has ended` | Start a new call and send its link; a call ends when its coach leaves, 30 seconds after the room is empty |
| No transcript lines, and the log shows no `no transcript` errors | Speak louder, or lower `AGENT_VAD_LEVEL` |
| Transcript lines but no hints | The model answered with no hint, or with something other than the JSON; the log shows `no hint: ...` for errors |
| `message not sent: not_found` in the log | The salesperson had left the room when the hint was ready |
| `message not sent: ...` with another code | The message connection of the coach failed; the code says why |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret, a made-up OpenAI-compatible server on `127.0.0.1` and a made-up room: the settings, the cutting into utterances, reading the model's JSON (also in a code fence), a salesperson and a customer speaking (each line of the transcript and the hint go to the salesperson's identity only, only the customer's words ask for a hint), no hint, the first send failing with `not_connected` and being sent again, the grants of the tokens, the passcode, and the HTTP API from the start of a call to the customer's reconnect, with invalid invite codes. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
