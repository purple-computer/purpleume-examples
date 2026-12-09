# Live captions with AssemblyAI streaming

A video call where everybody's words appear under the video while they speak, and settle into punctuated sentences when they finish. A Python program joins the room as a participant that publishes nothing, receives each microphone as its own track, and keeps one [AssemblyAI](https://www.assemblyai.com/) Universal Streaming session per speaker. The words of a turn become a partial line as they arrive; at the end of the turn AssemblyAI sends it again formatted (punctuation, capitals, numbers), and that replaces the partial line. The lines travel as `transcript` messages that the page shows with the speaker's name. The recipe is `Speaker.caption()` in [`captioner.py`](captioner.py).

**Status:** This example has not yet been tested with a real AssemblyAI account, nor on Railway or Render. It was tried against purpleUMe with a local server that answers like AssemblyAI's `/v3/ws`. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の AssemblyAI のアカウントと Railway・Render での動作をまだ確かめていません。AssemblyAI の `/v3/ws` と同じ形で答える手元のサーバーを使い、purpleUMe につないで確かめてあります。問題があれば Issue でお知らせください。

</details>

**The captioner adds one participant to the room while it listens: $0.072 an hour in a 720p room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 captioner-hours a month during the beta, on top of the people in the call. AssemblyAI bills the streaming session of every speaker. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`captioner.py`](captioner.py) | The captioner: joins the room with `purpleume.rtc`, starts a `Speaker` with its own AssemblyAI session for every microphone, and sends the turns with `rtc.send_transcript` |
| [`assemblyai.py`](assemblyai.py) | The session at `wss://streaming.assemblyai.com/v3/ws`: the query (rate, encoding, `format_turns`), audio, `Terminate`, and which `Turn` message is final |
| [`server.py`](server.py) | Serves the page, checks the passcode, signs the tokens and starts a captioner in each room that people join; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes camera and microphone, shows the captions (only from the captioner) and the transcript |
| [`test_captions.py`](test_captions.py) | Tests with a made-up AssemblyAI server on `127.0.0.1` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account and an [AssemblyAI](https://www.assemblyai.com/dashboard) API key.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/captions-assemblyai
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and `ASSEMBLYAI_API_KEY`. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in two browser windows, type the passcode, the same room name and two names, and click **Join**. Say a sentence and pause: the words appear while you speak, and the line is rewritten with punctuation when you stop.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `ASSEMBLYAI_API_KEY` | required | Sent in the `Authorization` header from the server only |
| `ASSEMBLYAI_SPEECH_MODEL` | empty | The streaming model; empty is AssemblyAI's default (English), `universal-streaming-multilingual` for other languages on its list |
| `CAPTION_LANGUAGE` | `en` | The language tag of the captions when AssemblyAI does not report one |
| `MAX_ROOMS` | `4` | Rooms with captions at the same time; more are refused |
| `PORT` | `3000` | The port of the page |

To caption a room of your own application instead, run `python captioner.py <room>` with the same `.env`.

## How it works

1. **Joining.** The page posts the passcode, the room and a name to `POST /api/token`. The server checks them, picks an identity (`user-...`), signs a token with the API key secret (which never leaves the server) and starts a captioner in that room unless one is there. People may publish camera and microphone and subscribe, but not send messages, so every caption on the page comes from the captioner.
2. **Listening.** The captioner's token has `publish: false`, `subscribe: true` and `message: true`. It joins with `rtc.connect(token, subscribe="audio", messages=True)`: every microphone arrives as its own track, so each line already knows who spoke.
3. **One session per speaker.** For each microphone, the captioner opens `wss://streaming.assemblyai.com/v3/ws?sample_rate=16000&encoding=pcm_s16le&format_turns=true` with the key in the `Authorization` header. `track.stream(16000)` gives 16-bit mono PCM at that rate, sent in pieces of 100 ms (AssemblyAI takes 50 ms to 1 second per message). While a microphone is muted, the captioner sends silence instead, so that a turn cut off by the mute can end.
4. **Turns.** Every `Turn` message carries a `turn_order`, which becomes the `segment` of the line, so the page replaces the line in place. The words of a turn in progress are a partial line. The end of a turn arrives twice with `format_turns`: first unformatted (`end_of_turn: true`), then formatted (`turn_is_formatted: true`); only the formatted one is sent as final.
5. **The end of a track.** When a speaker leaves or unpublishes, the captioner sends `{"type": "Terminate"}`, captions the last turn, and waits at most 5 seconds for the session to close.
6. **The page.** `room.on('message')` accepts the `transcript` topic only from the captioner's identity, shows the last two segments over the transcript, and appends final lines to it. The captioner leaves after it has been alone in the room for 30 seconds.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `captions-assemblyai`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `captions-assemblyai/render.yaml`. It asks for the same values.

Run one instance: the captioners live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and decide who may join which room.
- **Caption only who speaks.** Every microphone is one streaming session. In a webinar where a few presenters speak and many people watch, give viewers tokens with `publish: false`: they publish no microphone, so they open no session.
- **Show partial lines differently.** The formatted turn can differ from the partial words (capitals, numbers, punctuation). The page shows partial lines lighter, so the rewrite at the end of a turn does not look like an error.
- **Tell people that the call is transcribed.** The captioner is listed like any participant, with the name `Captions`. Their voices go to AssemblyAI; check AssemblyAI's terms for how audio is kept.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no captions for user-...: server rejected WebSocket connection: HTTP 401` | Check `ASSEMBLYAI_API_KEY` |
| `no captions for user-...` with another status, or the session closes at once | Check `ASSEMBLYAI_SPEECH_MODEL`, and the account's streaming limits in the AssemblyAI dashboard |
| No captions, and the log shows no `captioning ...` line | The captioner did not join: check the log for `the captioner could not stay in ...` |
| Lines appear but never become final | The turn did not end: pause for a moment after a sentence |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com` and `streaming.assemblyai.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings and the query of `/v3/ws`, which `Turn` messages are final, one speaker through a made-up AssemblyAI server on `127.0.0.1` (the `Authorization` header, partial lines before the formatted line, a segment per turn, `Terminate` at the end), silence sent while a microphone is muted, the transcript message and its retry while the message connection opens, the grants of both tokens, the passcode and the HTTP answers. No request leaves the machine.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
