# Describe what the camera sees

A page for blind and low-vision people: they point the phone's camera at a shelf, a letter or a street, hold one large button and ask what is there. A Python program in the same room takes one picture from the camera track when the question ends, sends it with the question to a vision model, sends the answer as a caption, which the page reads out through the screen reader, and speaks it. A question soon after an answer is a follow-up about the same picture. The recipe is `Describer._ask()` and `Describer._take_picture()` in [`describer.py`](describer.py).

**Status:** This example has not been tried with the real OpenAI API, nor on Railway or Render, nor on a phone. It was tried against purpleUMe in a desktop browser with a made-up server in place of OpenAI: the describer joined, received the question from the microphone and a 1280x720 picture from the camera, and its answer reached the page as a caption and as sound. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の OpenAI の API では確かめていません。Railway・Render やスマートフォンでの動作もまだです。OpenAI の代わりに偽のサーバーを使い、パソコンのブラウザーで purpleUMe につないで、説明係が部屋に入り、マイクの質問とカメラの 1280x720 の画像を受け取り、答えが字幕と声でページに届くところまで確かめてあります。問題があれば Issue でお知らせください。

</details>

**Each session is two participants in a 720p room: $0.144 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 690 session-hours a month during the beta. If your project moderates video by default, moderation is billed on top. OpenAI (or the server you use) bills speech to text, the vision model and text to speech. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`describer.py`](describer.py) | The describer: joins with `purpleume.rtc`, keeps the microphone's sound while the button is held, takes one picture from the camera track for each new question, asks the vision model, sends the answer as a caption and speaks it |
| [`llm.py`](llm.py) | `/audio/transcriptions`, `/chat/completions` with the picture as a JPEG, `/audio/speech` as streamed PCM; `to_jpeg()` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a private room for each session, signs the tokens and starts a describer there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Publishes the back camera and the microphone, muted; the hold-to-ask button (pointer, Space and Enter), typed questions, and the answers in a live region |
| [`test_describer.py`](test_describer.py) | Tests with a made-up OpenAI, room and camera |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and an OpenAI API key or another server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` with pictures, and `/audio/speech`.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/vision-describe
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start the camera**. Point the camera at something, hold **Hold to ask** (or Space), ask, and let go. To try it on a phone, serve the page over `https://` (see [Deploy it](#deploy-it)): browsers allow the camera only on `https://` pages and on `localhost`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_API_KEY` | required | For the question, the answer and the voice |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Another server with the same API |
| `OPENAI_STT_MODEL` | `gpt-4o-mini-transcribe` | What hears the question |
| `OPENAI_VISION_MODEL` | `gpt-4o-mini` | A model that takes pictures |
| `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | `gpt-4o-mini-tts`, `alloy` | The voice of the answers |
| `FOLLOW_UP_SECONDS` | `60` | After an answer, how long a question is about the same picture |
| `DESCRIBE_LANGUAGE`, `DESCRIBE_PROMPT` | empty | The language of the questions (`en`, `ja`, ...) and instructions for the vision model |
| `MAX_SESSIONS` | `4` | Sessions at the same time |
| `PORT` | `3000` | The port of the page |

To send a describer into a room of your own application instead, run `python describer.py <room>` with the same `.env`, and let your app send the messages below.

## How it works

1. **A session.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new private room (`describe-...`) and an identity (`user-...`), signs the token with the API key secret (which never leaves the server) and starts a describer in that room. The person may publish a camera and a microphone and send messages; the describer may publish a microphone only.
2. **The page.** It publishes the back camera (`publishCamera({ facingMode: 'environment' })`) and the microphone, muted (`setMuted`). While **Hold to ask** is held (pointer, or Space and Enter on the focused button), the microphone is unmuted and the page sends `{"state": "start"}`, then `{"state": "end"}` on the topic `describe.ask` to the describer only (`to`). The phone vibrates when the question is sent. A typed question goes as `{"text": "..."}`.
3. **The question.** The describer joins with `rtc.connect(token, subscribe="all", messages=True)`. It keeps the microphone's sound only between `start` and `end` (plus 0.4 seconds still on their way), and sends it to `/audio/transcriptions`.
4. **One picture.** For a new question, the describer opens a stream of the camera track, takes the first picture and closes the stream: opening it asks the phone for a keyframe, and nothing is decoded or kept between questions. A picture whose publication is `concealed` by moderation is never used. It asks for the top simulcast layer with `publication.set_quality("high")`, because labels and small print need the pixels. The picture becomes a JPEG of at most 1024 pixels on its longer side (PyAV, which `purpleume[rtc]` installs).
5. **The answer.** The question and the JPEG go to `/chat/completions` as an `image_url`, with instructions to answer in two or three short sentences, the most important fact first, to say when something cannot be read instead of guessing, and to suggest checking with a person for medicine, money or safety. The size of the picture goes with the question, so the model can say when it was too small.
6. **Caption first, then the voice.** `rtc.send_transcript` sends the answer, and the page puts it in a live region (`role="status"`) that the screen reader reads out; then the describer speaks it on its audio track from `/audio/speech` with `response_format: "pcm"`. A new question stops an answer that is still being spoken.
7. **Follow-ups.** For `FOLLOW_UP_SECONDS` after an answer, a question is about the same picture: the JPEG is sent again with the earlier questions and answers before it. After that, the next question takes a new picture.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `vision-describe`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `vision-describe/render.yaml`. It asks for the secret, the passcode and the OpenAI key.

Run one instance: the describers live in the server's process. Run it where the connection is good, so that it receives the top layer of the camera.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many sessions one person may start.
- **Answers can be wrong.** Say so in the app, as this page does, and do not present the answer as certain for medicine labels, money or anything that matters for safety.
- **Test with screen readers.** Try the page with TalkBack and VoiceOver: every state is announced, the button is large, and the answer is read once. A native Android or iOS app can do the same with the mobile SDKs and the same describer.
- **Image quality.** Ask people to hold the phone steady and close; the answer tells them when it could not read something. A steady 720p from the phone is what the describer can read.
- **Privacy.** The pictures and the questions go to the vision model and the speech server you configured; tell people so. The describer keeps the last picture in memory only for follow-ups, and nothing on disk.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `I cannot see the camera` | No picture arrived within 5 seconds: check that the camera is on and not hidden by moderation |
| `Something went wrong` and `no answer: vision: 400 ...` in the log | `OPENAI_VISION_MODEL` does not take pictures: use a model that does |
| The answer says the picture is too small | The describer received a low layer or a small camera picture: run it on a well-connected host, and use a camera that sends 720p |
| Nothing happens when the button is let go | The question was shorter than 0.3 seconds, or the microphone is blocked: allow it in the browser |
| No sound, and **Play sound** appears | The browser blocked playback: click it |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the JPEG (an odd size, and a large picture made smaller), the request to the vision model (the picture as a data URL, the size, the history), a spoken question and a typed follow-up (one picture for both, the top layer asked for, the stream closed, the captions, the sound), a new picture after the follow-up time, a concealed picture that is never described, a tap and unknown messages, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [simulcast](https://purpleume.com/docs/simulcast/), [browser SDK](https://purpleume.com/docs/web-sdk/).
