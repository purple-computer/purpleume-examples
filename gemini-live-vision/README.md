# An AI that watches the camera and answers with Gemini Live

Point the camera at something and ask about it out loud: a Python program in the room sees the picture, hears the question and answers by voice. The page publishes the camera and the microphone; the agent forwards the microphone continuously and about one camera frame a second to a [Gemini Live API](https://ai.google.dev/gemini-api/docs/live) session, and publishes the spoken answer as its own microphone. The question and the answer appear as captions. The recipe is `Agent.hear()` and `Agent.look()` in [`agent.py`](agent.py), and `Agent.answer()` beside them.

**Status:** This example has not yet been tested with a real Gemini API key, nor on Railway or Render. It was tried against purpleUMe with a local server that answers like the Live API's `BidiGenerateContent` (setup, audio and JPEG frames in, audio and transcriptions out). If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Gemini の API キーと Railway・Render での動作をまだ確かめていません。Live API の `BidiGenerateContent` と同じ形で答える手元のサーバー（設定、音声と JPEG のフレームを受け、音声と文字起こしを返す）を使い、purpleUMe につないで確かめてあります。問題があれば Issue でお知らせください。

</details>

**Each conversation is the user and the agent in a 720p room: $0.144 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 690 conversation-hours a month during the beta. If your project moderates video by default, the user's camera is moderated and billed on top. Gemini is billed by Google. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, sends the user's audio and sampled frames to Gemini, plays the answer through an `rtc.AudioSource`, and sends captions and agent state |
| [`gemini.py`](gemini.py) | The Live API session: the setup message (audio answers, both transcriptions, context compression), audio and JPEG frames as `realtimeInput`, and what the server's messages mean |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins with `@purpleume/rtc`, publishes the back camera (or a screen) and the microphone, plays the agent and shows the captions |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Live API server on `127.0.0.1` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account and a [Gemini API key](https://aistudio.google.com/apikey).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/gemini-live-vision
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `GEMINI_API_KEY`, and in `GEMINI_MODEL` a current Live API model that answers with audio (the names change often; take one from Google's Live API documentation). Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start**. Hold something up to the camera and ask "What is this?". Use headphones, so that the agent does not hear itself. On a phone, open the page over `https://` (for example through a tunnel): the back camera is used.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `GEMINI_API_KEY` | required | Sent in the `x-goog-api-key` header from the server only |
| `GEMINI_MODEL` | required | A Live API model that answers with audio |
| `GEMINI_VOICE` | empty | A prebuilt voice (`Puck`, `Kore`, ...); empty for the model's default |
| `AGENT_PROMPT` | empty | Instructions for the model instead of the built-in ones |
| `FRAMES_PER_SECOND` | `1` | Camera frames sent to the model each second, 0.1 to 5 |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room (`vision-...`) and an identity (`user-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. The user may publish camera, microphone and screen and subscribe, but not send messages, so every caption comes from the agent. The agent may publish a microphone, subscribe and send messages.
2. **The session.** The agent opens `wss://generativelanguage.googleapis.com/ws/...BidiGenerateContent` with the key in the `x-goog-api-key` header and sends a setup message: audio answers, transcription of what it hears and what it says, the instructions, and a sliding context window, without which a session with video ends after about two minutes. It waits for `setupComplete`.
3. **Hearing.** `track.stream(16000)` gives the user's microphone as 16-bit PCM at 16 kHz, sent as `realtimeInput.audio` (`audio/pcm;rate=16000`) every 100 ms. Gemini detects when the user has finished a question.
4. **Seeing.** The agent asks for the middle layer of the camera (`publication.set_quality("medium")`, 640x360 of a 1280x720 camera), reads `track.stream()` and takes about one frame a second: `frame.to_rgb()`, resized to at most 768 pixels and encoded as JPEG with Pillow on a worker thread, sent as `realtimeInput.video`. When the user shares a screen, the newest video is the one the model sees; when it ends, the camera again.
5. **Answering.** Gemini's audio arrives as 24 kHz PCM and goes into an `rtc.AudioSource(24000)` that the agent published. When the user talks over the answer, Gemini says `interrupted` and the agent drops what it has not played (`AudioSource.clear()`).
6. **Captions and state.** The pieces of `inputTranscription` and `outputTranscription` grow two lines per turn (`q-<n>` with the user as `speaker`, `a-<n>` for the agent), sent with `rtc.send_transcript` and made final at `turnComplete`. `rtc.send_agent_state` sends `speaking` with the first audio of an answer and `listening` after it.
7. **Long conversations.** When the server ends a session (its time limit, `goAway`), the agent opens a new one; three sessions in a row that end within seconds stop it. The agent leaves after it has been alone in the room for 30 seconds.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `gemini-live-vision`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `gemini-live-vision/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. Each conversation decodes the user's video, so give the service about one CPU core per two or three conversations.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Frames and delay.** The model sees only the frames you send. Fewer, smaller frames keep the delay and the cost down; fast-moving scenes need more. Measure the time from the end of a question to the first spoken word, and lower `FRAMES_PER_SECOND` if it grows.
- **Session limits.** Google sets how long a Live session lasts, how many run at once per key, and what each costs. A new session starts without the earlier conversation; to carry it over, pass a short summary in the instructions of the next session, or use the Live API's session resumption.
- **Tell people what the AI sees.** The agent is listed like any participant, with the name `Vision assistant`. Tell users that their camera and voice are sent to Google's Gemini service.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no Gemini session: ... API key not valid` | Check `GEMINI_API_KEY` |
| `no Gemini session: ...` naming the model, or `Gemini ended three sessions right after opening them` | `GEMINI_MODEL` is not a Live API model that answers with audio: take a current name from Google's documentation |
| The agent answers but never about the picture | The log shows no `watching the camera of ...`: the page did not publish a camera, or the browser refused it |
| The agent hears itself and answers its own words | Use headphones |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com` and `generativelanguage.googleapis.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings and the setup message, the parsing of server messages (audio, both transcriptions, `interrupted`, `goAway`), the JPEG size, a conversation through a made-up Live API server on `127.0.0.1` (the key header, audio and a frame sent, the answer played, the captions of both sides, the agent state), sessions that end at once, an interruption, only the newest video sent and at most one frame a second, a refused setup, the grants of both tokens, the passcode and the HTTP answers. No request leaves the machine.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [simulcast](https://purpleume.com/docs/simulcast/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
