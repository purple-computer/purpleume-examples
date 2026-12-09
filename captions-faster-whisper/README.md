# Live captions with faster-whisper on your own machine

A video call where everybody's words appear under the video while they speak. A Python program joins the room as a participant that publishes nothing, receives each microphone as its own track, and runs [faster-whisper](https://github.com/SYSTRAN/faster-whisper) on your CPU or GPU: the audio never goes to a hosted speech service. Each phrase arrives as a partial line about every second and is replaced by the final line when the speaker pauses, as `transcript` messages that the page shows with the speaker's name. The recipe is `Speaker.caption()` in [`captioner.py`](captioner.py).

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below, and was tried against purpleUMe with the `tiny` model on a CPU. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動き、CPU と `tiny` モデルで purpleUMe につないで確かめてあります。問題があれば Issue でお知らせください。

</details>

**The captioner adds one participant to the room while it listens: $0.072 an hour in a 720p room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 captioner-hours a month during the beta, on top of the people in the call. Whisper runs on your machine, so speech recognition is the cost of that machine. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`captioner.py`](captioner.py) | The captioner: joins the room with `purpleume.rtc`, starts a `Speaker` for every microphone, and sends partial and final lines with `rtc.send_transcript` |
| [`whisper.py`](whisper.py) | `Phrases` cuts one speaker's sound into phrases by loudness; `Whisper` loads the model once and transcribes one phrase at a time |
| [`server.py`](server.py) | Serves the page, checks the passcode, signs the tokens and starts a captioner in each room that people join; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes camera and microphone, shows the captions (only from the captioner) and the transcript |
| [`test_captions.py`](test_captions.py) | Tests with a made-up model and room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later and a purpleUMe account. The `base` model takes about 150 MB of disk and runs on a recent laptop CPU; a GPU needs CUDA 12 and cuDNN 9.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/captions-faster-whisper
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a `ROOM_PASSCODE` of at least 12 characters. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in two browser windows, type the passcode, the same room name and two names, and click **Join**. Say something: after the first phrase the model is downloaded (once) and the captions start.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `WHISPER_MODEL` | `base` | `tiny`, `base`, `small`, `medium`, `large-v3`, `turbo`, or the folder of a converted model |
| `WHISPER_DEVICE` | `auto` | `cpu`, `cuda` or `auto` |
| `WHISPER_COMPUTE_TYPE` | `default` | `int8` on a CPU, `float16` on a GPU |
| `WHISPER_MODELS_DIR` | the Hugging Face cache | Where downloaded models are kept (`/models` in the container) |
| `CAPTION_LANGUAGE` | empty | The language of the rooms (`en`, `ja`); empty detects it for each phrase |
| `MAX_ROOMS` | `4` | Rooms with captions at the same time; more are refused |
| `CAPTION_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To caption a room of your own application instead, run `python captioner.py <room>` with the same `.env`.

## How it works

1. **Joining.** The page posts the passcode, the room and a name to `POST /api/token`. The server checks them, picks an identity (`user-...`), signs a token with the API key secret (which never leaves the server) and starts a captioner in that room unless one is there. People may publish camera and microphone and subscribe, but not send messages, so every caption on the page comes from the captioner.
2. **Listening.** The captioner's token has `publish: false`, `subscribe: true` and `message: true`. It joins with `rtc.connect(token, subscribe="audio", messages=True)`: every microphone arrives as its own track, so each line already knows who spoke, without speaker diarization. `track.stream(16000)` gives 16-bit mono PCM at the rate Whisper takes.
3. **Phrases.** `Phrases` starts a phrase after three loud 20 ms chunks and ends it after 0.6 seconds of quiet (or at 12 seconds). While somebody speaks, it hands over the sound so far about every second.
4. **Partial and final lines.** The sound so far becomes a partial line (`final: false`) when the model is free; a busy machine skips partials instead of falling behind. When the phrase ends, the whole phrase is transcribed for the final line with the same `segment`, so it replaces the partial one. Finals are transcribed in order, after any partial of the same phrase.
5. **One model.** The model is loaded on the first phrase and shared by every room in the process, one phrase at a time. `condition_on_previous_text=False` keeps a phrase from repeating the last one.
6. **The page.** `room.on('message')` accepts the `transcript` topic only from the captioner's identity, shows the last two segments over the transcript, and appends final lines to it.
7. **Leaving.** The captioner leaves after it has been alone in the room for 30 seconds.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `captions-faster-whisper`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `ROOM_PASSCODE` in the service's variables, and attach a volume at `/models` so the model is not downloaded again after each deploy.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `captions-faster-whisper/render.yaml`. Add a disk at `/models` for the same reason.

Run one instance: the captioners and the model live in the server's process. The image runs on the CPU; choose an instance with at least 2 GB of memory for `base`. For a GPU host, build from an image with CUDA 12 and cuDNN 9 and set `WHISPER_DEVICE=cuda`.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and decide who may join which room.
- **Size the machine.** Time how long one ten-second phrase takes with the model you choose; captions trail speech by about the phrase length plus that time. Talk in several rooms at once and set `MAX_ROOMS` to what the machine keeps up with. On a GPU, `small` or `turbo` are more accurate at the same delay as `base` on a CPU.
- **Set the language.** When you know the language of a room, set `CAPTION_LANGUAGE` (or pass it per room): detection on short phrases can switch languages.
- **Tell people that the call is transcribed.** The captioner is listed like any participant, with the name `Captions`. The text goes to everybody in the room; what you keep of it is up to your application.
- **Licences.** faster-whisper is MIT-licensed and the Whisper models are MIT-licensed. `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| No captions, and the log shows no `captioning ...` line | The captioner did not join: check the log for `the captioner could not stay in ...` |
| No captions, and the log shows `captioning ...` | Speak louder, or lower `CAPTION_VAD_LEVEL`. The first phrase waits for the model to download |
| `Library cudnn... not found` or `CUDA failed` | Install CUDA 12 and cuDNN 9, or set `WHISPER_DEVICE=cpu` |
| Captions lag further and further behind | The machine is too slow for the model: choose a smaller model, a GPU, or fewer rooms |
| Captions in the wrong language | Set `CAPTION_LANGUAGE` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the cutting into phrases (partials about every second, a click dropped), two phrases of one speaker through a made-up model (partial and final lines, segments, a partial never after its final), the transcript message and its retry while the message connection opens, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or Hugging Face, and no model is loaded.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
