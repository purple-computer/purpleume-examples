# purpleUMe as a Pipecat transport

A [Pipecat](https://github.com/pipecat-ai/pipecat) voice pipeline that talks with people in a purpleUMe room. [`transport.py`](transport.py) is a Pipecat transport written around `purpleume.rtc`: its input pushes the caller's microphone into the pipeline as audio frames, and its output plays the pipeline's audio into the room as the bot's microphone track. Between them runs an ordinary Pipecat pipeline: speech to text, an LLM and text to speech over the OpenAI-style API, with Pipecat's turn detection and interruptions. The recipe is `PurpleumeOutputTransport` and `PurpleumeInputTransport._read()` in [`transport.py`](transport.py) and `build()` in [`bot.py`](bot.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against the real OpenAI API or with the Silero voice detection on real speech: its tests and our call through purpleUMe used a made-up OpenAI-compatible server and the loudness detection (`AGENT_VAD=level`). It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作、本物の OpenAI API での動作、実際の声での Silero の発話検出をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーと、音の大きさによる検出（`AGENT_VAD=level`）を使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. The speech and model requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`transport.py`](transport.py) | The Pipecat transport: `PurpleumeInputTransport` reads a remote microphone track at the pipeline's rate, `PurpleumeOutputTransport` writes into an `rtc.AudioSource` at the pace it is played and clears it on an interruption |
| [`bot.py`](bot.py) | Joins the room, builds the pipeline (`OpenAISTTService`, `OpenAILLMService`, `OpenAITTSService`, Silero or loudness VAD) and runs it with `WorkerRunner`; sends captions and the bot's state to the room |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each call, signs the tokens and starts a bot there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the bot, shows the captions and what the bot is doing |
| [`test_bot.py`](test_bot.py) | Tests, including one turn through the whole pipeline with a made-up OpenAI-compatible server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.12 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` (streamed) and `/audio/speech` (with `response_format: pcm`): OpenAI itself, or servers of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/pipecat
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the key and the model names. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Call**. Say something; talk over the answer to stop it. Use headphones, so that the bot does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The OpenAI-style server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text, the answers and text to speech, and the voice |
| `AGENT_LANGUAGE` | `en` | The language that is spoken |
| `AGENT_PROMPT` | a short assistant | Instructions for the model (`system_instruction`) |
| `AGENT_VAD` | `silero` | `silero`: Pipecat's Silero model; `level`: anything louder than `AGENT_VAD_LEVEL` is speech |
| `AGENT_VAD_LEVEL` | `500` | For `AGENT_VAD=level`: how loud 20 ms of sound must be |
| `MAX_CONVERSATIONS` | `4` | Calls at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `pipecat-` | The beginning of the room names this server picks |
| `PIPECAT_LOG_LEVEL` | `INFO` | Pipecat's log level (`DEBUG` shows every frame) |
| `PORT` | `3000` | The port of the page |

To send the bot into a room of your own application instead, run `python bot.py <room>` with the same `.env`.

## How it works

1. **A call.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`pipecat-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts a bot in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The bot may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the bot.
2. **Joining.** `bot.run()` joins with `rtc.connect(token, subscribe="audio", messages=True)`, publishes an `rtc.AudioSource` at 24 kHz and builds a `PurpleumeTransport` around the room and the source. Each microphone track the room subscribes to is offered to the transport.
3. **Audio in.** `PurpleumeInputTransport` reads the track with `track.stream(16000)`, so the room hands over 16-bit mono PCM already at the pipeline's input rate, and pushes each 20 ms chunk with `push_audio_frame(InputAudioRawFrame(...))`. From there it is Pipecat: the VAD in the user aggregator finds speech, `SpeechTimeoutUserTurnStopStrategy` ends the turn, `OpenAISTTService` transcribes it.
4. **Audio out.** `OpenAILLMService` streams the answer, `OpenAITTSService` turns each sentence into 24 kHz PCM, and Pipecat's output transport calls `write_audio_frame` in chunks of 40 ms. `PurpleumeOutputTransport` pushes each chunk into the `AudioSource` and returns only when less than 0.1 seconds wait in it, like a sound card, so Pipecat knows when the bot is speaking. When the caller talks over the bot, Pipecat sends an `InterruptionFrame` and the transport drops what is queued (`AudioSource.clear()`).
5. **Messages to the page.** The aggregators' events (`on_user_turn_stopped`, `on_assistant_turn_started`, `on_assistant_turn_stopped`) become `rtc.send_transcript` (topic `transcript`) and `rtc.send_agent_state` (topic `agent.state`). The page trusts these messages only from the bot's identity.
6. **Leaving.** After 30 seconds alone in the room the bot cancels the runner and leaves.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `pipecat`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `pipecat/render.yaml`. It asks for the same values.

Run one instance: the bots live in the server's process. Silero runs on the CPU; measure how many calls one instance carries.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many calls one person may start.
- **Text to speech.** Pipecat 1.18 marks `OpenAITTSService` (the HTTP `/audio/speech`) as deprecated and notes that OpenAI ends its Speech API models on January 6, 2027. It stays here because any OpenAI-style speech server answers it. With OpenAI itself, replace it with `OpenAIRealtimeTTSService`; any other Pipecat TTS service works the same way, because the transport only sees audio frames.
- **Other services.** The transport does not depend on the services: swap in any Pipecat STT, LLM or TTS service, or a speech-to-speech service, and keep `transport.input()` first and `transport.output()` after the speech.
- **Turn detection.** `SpeechTimeoutUserTurnStopStrategy` ends a turn after a pause. Pipecat's default is a smart-turn model; add it when callers pause in the middle of sentences.
- **Several people in one room.** The input transport reads one microphone at a time, the first that arrives. For more speakers, read several tracks and either mix them or run one pipeline per person.
- **Tell people that an agent listens.** The bot is listed like any participant, with the name `Assistant`. What callers say goes to the servers you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Pipecat is BSD-2-Clause; check the licences of the models you use, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| The bot never answers, and the log shows no request to the server | The VAD hears no speech: with `AGENT_VAD=level`, speak louder or lower `AGENT_VAD_LEVEL` |
| `... 404 ...` from `/chat/completions` or `/audio/speech` | Check `OPENAI_BASE_URL` (up to and including `/v1`) and the model names |
| The bot's voice is noise or too fast | The speech server ignores `response_format: pcm`; use one that returns raw 24 kHz PCM |
| The bot answers itself | Use headphones: it hears its own voice from the speakers |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret and a made-up OpenAI-compatible server on `127.0.0.1`: the settings, the loudness VAD, the output transport's pacing, one turn through the whole pipeline (a tone goes in through the transport at 16 kHz, the made-up server transcribes it and streams an answer, and the spoken answer comes out of the transport; the captions and the states reach the room), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
