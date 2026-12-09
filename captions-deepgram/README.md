# Live captions with Deepgram streaming

A video call where everybody's words appear under the video as they are spoken. A Python program joins the room as a participant that publishes nothing, receives each microphone as its own track, and keeps one [Deepgram](https://deepgram.com/) live transcription connection per speaker. Deepgram's interim results become partial lines and its final results replace them, as `transcript` messages that the page shows with the speaker's name. The recipe is `Speaker.caption()` in [`captioner.py`](captioner.py).

**Status:** This example has not yet been tested with a real Deepgram account, nor on Railway or Render. It was tried against purpleUMe with a local server that answers like Deepgram's `/v1/listen`. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の Deepgram のアカウントと Railway・Render での動作をまだ確かめていません。Deepgram の `/v1/listen` と同じ形で答える手元のサーバーを使い、purpleUMe につないで確かめてあります。問題があれば Issue でお知らせください。

</details>

**The captioner adds one participant to the room while it listens: $0.072 an hour in a 720p room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 captioner-hours a month during the beta, on top of the people in the call. Deepgram bills the streamed audio of every speaker. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`captioner.py`](captioner.py) | The captioner: joins the room with `purpleume.rtc`, starts a `Speaker` with its own Deepgram connection for every microphone, and sends the results with `rtc.send_transcript` |
| [`deepgram.py`](deepgram.py) | The connection to `wss://api.deepgram.com/v1/listen`: the query (model, language, interim results, smart formatting, key terms), audio, `KeepAlive`, `CloseStream` and the results |
| [`server.py`](server.py) | Serves the page, checks the passcode, signs the tokens and starts a captioner in each room that people join; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes camera and microphone, shows the captions (only from the captioner) and the transcript |
| [`test_captions.py`](test_captions.py) | Tests with a made-up Deepgram server on `127.0.0.1` |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account and a [Deepgram](https://console.deepgram.com/) API key.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/captions-deepgram
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and `DEEPGRAM_API_KEY`. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in two browser windows, type the passcode, the same room name and two names, and click **Join**. Say something: the words appear while you speak.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `DEEPGRAM_API_KEY` | required | Sent as `Authorization: Token ...` from the server only |
| `DEEPGRAM_MODEL` | `nova-3` | The Deepgram model |
| `CAPTION_LANGUAGE` | `en` | The language of the rooms; `multi` with `nova-3` for conversations that switch languages |
| `DEEPGRAM_KEYTERMS` | empty | Names and words to recognise better, separated by commas (`keyterm` in the query) |
| `MAX_ROOMS` | `4` | Rooms with captions at the same time; more are refused |
| `PORT` | `3000` | The port of the page |

To caption a room of your own application instead, run `python captioner.py <room>` with the same `.env`.

## How it works

1. **Joining.** The page posts the passcode, the room and a name to `POST /api/token`. The server checks them, picks an identity (`user-...`), signs a token with the API key secret (which never leaves the server) and starts a captioner in that room unless one is there. People may publish camera and microphone and subscribe, but not send messages, so every caption on the page comes from the captioner.
2. **Listening.** The captioner's token has `publish: false`, `subscribe: true` and `message: true`. It joins with `rtc.connect(token, subscribe="audio", messages=True)`: every microphone arrives as its own track, so each line already knows who spoke, and Deepgram's diarization is not needed.
3. **One connection per speaker.** For each microphone, the captioner opens `wss://api.deepgram.com/v1/listen` with `encoding=linear16&sample_rate=16000`, `interim_results`, `punctuate`, `smart_format`, `endpointing=300` and a `keyterm` for each word of `DEEPGRAM_KEYTERMS`. `track.stream(16000)` gives 16-bit mono PCM at that rate, sent in pieces of 100 ms.
4. **A muted microphone.** Nothing arrives from a muted microphone, and Deepgram closes a connection that gets no audio for about 10 seconds: every 5 seconds without audio, the captioner sends `{"type": "KeepAlive"}`.
5. **Partial and final lines.** Each `Results` message becomes a line: `is_final: false` a partial one, `is_final: true` the final one. All results of one stretch of speech share a `segment`, so the page replaces the partial line in place; a final result starts the next segment.
6. **The end of a track.** When a speaker leaves or unpublishes, the captioner sends `{"type": "CloseStream"}`, captions what Deepgram still sends, and waits at most 5 seconds for it to close.
7. **The page.** `room.on('message')` accepts the `transcript` topic only from the captioner's identity, shows the last two segments over the transcript, and appends final lines to it. The captioner leaves after it has been alone in the room for 30 seconds.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `captions-deepgram`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `captions-deepgram/render.yaml`. It asks for the same values.

Run one instance: the captioners live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and decide who may join which room.
- **Turn captions on when they are wanted.** A connection per speaker means a ten-person call streams ten times. Start the captioner when somebody asks for captions (a button that calls your server, which checks that it is the host) instead of for every room, and stop it when nobody needs them.
- **Key terms.** Product names and people's names are where speech recognition fails most. Pass them per room, for example from the meeting's invitation list.
- **Tell people that the call is transcribed.** The captioner is listed like any participant, with the name `Captions`. Their voices go to Deepgram; check Deepgram's terms for how audio is kept.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no captions for user-...: server rejected WebSocket connection: HTTP 401` | Check `DEEPGRAM_API_KEY` |
| `... HTTP 400` | Deepgram refused the query: check `DEEPGRAM_MODEL` and `CAPTION_LANGUAGE` (not every model has every language) |
| No captions, and the log shows no `captioning ...` line | The captioner did not join: check the log for `the captioner could not stay in ...` |
| Captions stop after somebody was muted for a while | The connection was closed: check that the log shows no error, and that outgoing WebSocket connections to `api.deepgram.com` stay open |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings and the query of `/v1/listen` (key terms, encoding, rate, interim results), the parsing of results, one speaker through a made-up Deepgram server on `127.0.0.1` (the `Token` header, interim lines before their final line, a new segment after each final result, `CloseStream` at the end), `KeepAlive` while a microphone sends nothing, the transcript message and its retry while the message connection opens, the grants of both tokens, the passcode and the HTTP answers. No request leaves the machine.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
