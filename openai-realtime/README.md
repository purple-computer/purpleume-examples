# OpenAI Realtime API in a purpleUMe call

A caller talks to a speech-to-speech model from a web page. A Python program joins the room as a participant, streams the caller's microphone into a session of the [OpenAI Realtime API](https://platform.openai.com/docs/guides/realtime) over a WebSocket, and plays the model's spoken answers into the room as its own microphone track. The model decides when the caller has finished a turn, and the caller can talk over an answer to stop it. The recipe is `Bridge.handle()` in [`agent.py`](agent.py) and the session in [`realtime.py`](realtime.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against the real OpenAI Realtime API: its tests and our call through purpleUMe used a made-up Realtime server that speaks the same events. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の OpenAI Realtime API での動作をまだ確かめていません。テストと purpleUMe での通話の確認には、同じイベントを話す偽の Realtime サーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. The Realtime API is billed by OpenAI. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent in the room: joins with `purpleume.rtc`, sends the caller's audio to the session 100 ms at a time, and turns the session's events into the agent's voice, captions and state |
| [`realtime.py`](realtime.py) | The Realtime session: the WebSocket, `session.update` (voice, instructions, PCM at 24 kHz, `server_vad`), `input_audio_buffer.append` and `conversation.item.truncate` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each call, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and what the agent is doing |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Realtime server on `127.0.0.1` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and an OpenAI API key that may use a Realtime model.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/openai-realtime
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Call**. Say something, wait for the answer, and talk over the next one: it stops. Use headphones, so that the model does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_API_KEY` | required | The OpenAI key; it stays with the agent |
| `OPENAI_REALTIME_MODEL` | required | The Realtime model, for example `gpt-realtime` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | The agent opens `wss://` + this + `/realtime` |
| `OPENAI_REALTIME_VOICE` | `marin` | The voice of the answers |
| `OPENAI_TRANSCRIBE_MODEL` | empty | The model that writes the caller's words as captions; empty: no captions of the caller |
| `AGENT_PROMPT` | a short assistant | Instructions for the model |
| `MAX_CONVERSATIONS` | `4` | Calls at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `realtime-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A call.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`realtime-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **The session.** The agent opens the Realtime WebSocket with the OpenAI key, sends `session.update` with the instructions, the voice, PCM at 24 kHz in both directions and `turn_detection: server_vad`, and then joins the room with `rtc.connect(token, subscribe="audio", messages=True)`.
3. **Audio in.** The caller's microphone arrives as 16-bit PCM at 24 kHz (`track.stream(24000)`), the format the session takes, so no resampling is needed. Every 100 ms of it goes into `input_audio_buffer.append`. The server finds the end of each turn and starts an answer by itself.
4. **Audio out.** Each `response.output_audio.delta` is decoded and pushed into an `rtc.AudioSource`, which sends it into the room in real time; the source holds up to two minutes, so a long answer never stops the agent from reading events. `response.output_audio_transcript.*` and `conversation.item.input_audio_transcription.completed` become captions with `rtc.send_transcript`, and `rtc.send_agent_state` says `listening`, `thinking` or `speaking`.
5. **Interruptions.** When `input_audio_buffer.speech_started` arrives while an answer is still playing, the server has already cancelled the answer; the agent drops the sound that was not sent yet (`AudioSource.clear()`) and sends `conversation.item.truncate` with how many milliseconds the caller heard, so the model's memory of the conversation holds only that part.
6. **Leaving.** The agent leaves after 30 seconds alone in the room, and closes the session with it.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `openai-realtime`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `openai-realtime/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many calls one person may start: each call holds a Realtime session open.
- **Several people in one room.** The agent listens to the first microphone in the room. For a call with several people, decide whose voice goes to the session, or mix the microphones before sending them, and name the speakers in the instructions.
- **Session length.** A Realtime session has a maximum length set by OpenAI. For calls that may run longer, open a new session when the old one closes and send a short summary of the conversation as its first item.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Assistant`. What callers say goes to OpenAI.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `the agent could not stay in ...: server rejected WebSocket connection: HTTP 401` | Check `OPENAI_API_KEY` |
| `realtime error: model_not_found ...` or HTTP 404 | Check `OPENAI_REALTIME_MODEL`; the key's project must have access to that model |
| `realtime error: ...` about the session | The server refused part of `session.update`, for example the voice or the transcription model |
| The agent answers itself | Use headphones: the model hears its own voice from the speakers |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com` and `api.openai.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret and a made-up Realtime server on `127.0.0.1`: the settings and the WebSocket URL, the `session.update`, one turn through the server (the `Authorization` header, the audio deltas pushed into the agent's track, the captions of both sides and the states), an interruption (the sound that was not played is dropped and the answer is truncated at what was heard), the event names of the beta, a refused connection, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
