# Live captions with Whisper, from a Python participant

A Python program joins a room as a participant called `captions` that publishes nothing. It receives every microphone as its own track, cuts each one into phrases by loudness, sends each phrase to a Whisper model behind the OpenAI-style `POST /audio/transcriptions` (OpenAI, Groq, or a server of your own), and sends the text back into the room with `send_transcript`: a partial line about every second while somebody speaks, and the final line when they pause. Every line carries the identity of the person who said it. The captioner starts by itself when a room starts (`room.started` webhook), or when your backend asks for it. The recipe is `run()` and `Speaker` in [`captioner.py`](captioner.py).

**Status:** This example has not yet been tested on Railway or Render, and not with a real Whisper API: the checks used a stand-in server that answers like `/audio/transcriptions`. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の Whisper の API での動作をまだ確かめていません（確認には `/audio/transcriptions` と同じ形で答える代わりのサーバーを使いました）。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The captioner adds one participant to the room while it listens: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 captioner-hours a month in 720p rooms during the beta. Speech to text is billed by its provider. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`captioner.py`](captioner.py) | `run()` joins with `purpleume.rtc` and starts a `Speaker` for each microphone track; `Phrases` cuts the sound into phrases; `send_line()` sends `send_transcript` and tries again while the message connection opens |
| [`speech.py`](speech.py) | `POST /audio/transcriptions` with a WAV file of one phrase and `response_format: verbose_json` (the text and the language) |
| [`server.py`](server.py) | `POST /webhooks/purpleume` (`room.started` and `room.finished`, signature checked on the raw body), `POST /api/captions`, `POST /api/captions/stop`, `GET /api/captions`, `GET /healthz` |
| [`test_captioner.py`](test_captioner.py) | Tests with a made-up speech server and signed webhooks |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`: OpenAI (`whisper-1`), another provider, or [Speaches](https://github.com/speaches-ai/speaches) on your own machine. Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-captions
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters and the speech server (`OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_STT_MODEL`). Start the server:

   ```sh
   python server.py
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both. Then ask for captions in its room:

   ```sh
   curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/captions
   ```

   The log shows `captioning <identity>` for each microphone. Talk: every tab receives `message` events on the topic `transcript`.

5. Stop with `POST /api/captions/stop` and the same body, or leave the room: the captioner leaves 30 seconds after the last person.

To caption every room that starts, without calling the API: in the dashboard, add a webhook endpoint `https://<your server>/webhooks/purpleume` with the events `room.started` and `room.finished`, put its signing secret in `PURPLEUME_WEBHOOK_SECRET`, and set `CAPTION_ROOM_PREFIX` to the beginning of the rooms' names that get captions (empty: every room). For one room without the server, run `python captioner.py <room>`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the captioner's token on this server |
| `HOST_PASSCODE` | required for the API | 12 or more characters; the Bearer token of `/api/captions` |
| `PURPLEUME_WEBHOOK_SECRET` | empty | The endpoint's signing secret (`whsec_...`); empty: webhooks are refused |
| `CAPTION_ROOM_PREFIX` | empty | Rooms starting with this get captions on `room.started` |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_STT_MODEL` | required (key: empty) | The speech server, its key and the model |
| `CAPTION_LANGUAGE` | empty | The language spoken (`en`, `ja`, ...); empty: detected for each phrase |
| `CAPTION_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `MAX_ROOMS` | `10` | Rooms captioned at the same time |
| `PORT` | `8080` | The port of the server |

## How it works

1. **Starting.** On `room.started` the server checks the `Purpleume-Signature` header on the raw body with `verify_webhook_request`, skips an event id it has seen (deliveries are retried), and starts a captioner if the room's name starts with `CAPTION_ROOM_PREFIX`. `room.finished` stops it. `POST /api/captions` does the same for one room, with the Bearer passcode.
2. **Token.** The captioner's token is signed on the server with `AccessToken(secret).mint(...)`, identity `captions`, and the grants written out: `Grants(publish=False, subscribe=True, message=True)`. It joins with `rtc.connect(token, subscribe="audio", messages=True, on_event=..., get_token=...)`; `get_token` signs a new token when the SDK reconnects after the first one has expired.
3. **One track per speaker.** Each `TrackSubscribed` event for a microphone starts a `Speaker`, which reads the track with `track.stream(16000)`: 16-bit mono PCM at 16 kHz, what Whisper takes. Nobody's name is guessed from a mixed stream.
4. **Phrases.** `Phrases` starts a phrase after 60 ms of sound louder than `CAPTION_VAD_LEVEL` and ends it after 0.6 seconds of quiet, or at 12 seconds. While somebody speaks, the sound so far goes to the speech server about every second; a speaker has one such request at a time, so a slow server skips partial lines instead of falling behind.
5. **Lines.** The text goes back with `rtc.send_transcript(room, text, segment=..., final=..., speaker=identity, language=...)` on the topic `transcript`. A phrase is one `segment`: its partial lines are replaced by the final one, and the final lines of a speaker are sent in order. Right after joining, the message connection can still answer `not_connected`; `send_line()` tries again for a few seconds.
6. **Leaving.** The captioner leaves on stop, 30 seconds after it is alone, or when the room ends.

### Show the captions in your app

Every app in the room receives the lines as `message` events. With the browser SDK:

```js
const lines = new Map(); // segment -> { speaker, text, final }
room.on('message', (m) => {
  if (m.topic !== 'transcript') return;
  const line = JSON.parse(m.payload); // { segment, text, final, speaker, language }
  lines.set(line.segment, line);      // a partial line is replaced by the next one
  render(lines);
});
```

The React, React Native, Android and iOS SDKs have the same `message` event. Give the people's tokens `message: false` if only the captioner should send on the room's topics.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `live-captions`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `live-captions/render.yaml`. It asks for the same values.

Run one instance: the captioners live in the server's process, and a second instance would send every room a second captioner.

## Before you go live

- **Tell people captions are on.** The captioner is listed like any participant, with the name `Captions`; hide it from your video grid by its identity, and say in the call that speech is turned into text. What people say goes to the speech server you configured.
- **Service credentials.** `HOST_PASSCODE` stands in for how your backend calls this service. Keep `/api/captions` on a private network or behind your own authentication.
- **The cost of the speech server.** Partial lines send the same phrase several times. For a provider that bills by the second of audio, raise `Phrases.PARTIAL_EVERY` or send only final lines.
- **The language.** Detection per phrase can switch on short phrases. If you know the room's language, set `CAPTION_LANGUAGE`.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or the API's answer | Add the variable to `.env` or the service's variables and restart |
| `401 Send Authorization: Bearer <HOST_PASSCODE>` | Send the `HOST_PASSCODE` of the server |
| `400 bad signature (mismatch)` on the webhook | `PURPLEUME_WEBHOOK_SECRET` is not the secret of this endpoint |
| The webhook answers 200 but no captioner joins | The room's name does not start with `CAPTION_ROOM_PREFIX` |
| `no caption for ...: /audio/transcriptions: 401 ...` | Check `OPENAI_API_KEY` |
| `no caption for ...: ... 404 ...` | Check `OPENAI_BASE_URL` (it ends in `/v1` for most servers) and `OPENAI_STT_MODEL` |
| `captioning ...` but no lines | Speak louder, or lower `CAPTION_VAD_LEVEL` |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the settings, the captioner's grants, the cutting into phrases, the request to `/audio/transcriptions` and its errors, partial and final lines of two phrases through a made-up speech server (no partial after its final), sending again while the message connection opens, signed `room.started` and `room.finished` webhooks with a redelivery and a wrong signature, the passcode and the HTTP answers. No request goes to purpleUMe or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/).
