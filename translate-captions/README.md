# Translated live captions

A video call where each person reads the captions in the language they choose. A Python program joins the room as a participant that publishes nothing. It transcribes each speaker line by line, and the speech model says which language each line was in. The line goes to everybody as it was said, and a translation goes to the people who read another language, one translation per language and addressed to them with `to`. The recipe is `Captioner._caption()` in [`captioner.py`](captioner.py).

**Status:** This example has not been tried with the real OpenAI API, nor on Railway or Render. It was tried against purpleUMe with a made-up server in place of OpenAI: two people in a call saw each other, both got the line as it was said, and only the one who chose Japanese, then Spanish, got the translation. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の OpenAI の API では確かめていません。Railway・Render での動作もまだです。OpenAI の代わりに偽のサーバーを使って purpleUMe につなぎ、2人の通話でお互いの映像が届き、2人とも元の言葉の字幕を受け取り、日本語（途中からスペイン語）を選んだ人にだけ訳が届くところまで確かめてあります。問題があれば Issue でお知らせください。

</details>

**The captioner adds one participant to the room while it listens: $0.072 an hour in a 720p room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 captioner-hours a month during the beta, on top of the people in the call. OpenAI (or the server you use) bills speech to text and the translations. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`captioner.py`](captioner.py) | The captioner: joins with `purpleume.rtc` without publishing, cuts each speaker's microphone into lines, keeps the table of who reads which language, sends each line and its translations |
| [`llm.py`](llm.py) | `/audio/transcriptions` with `response_format: verbose_json` (text and language) and `/chat/completions` for one translation |
| [`server.py`](server.py) | Serves the page, checks the passcode, signs the tokens and starts a captioner in each room; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the call with `@purpleume/rtc`, sends the chosen language to the captioner, shows the line and replaces it with the translation when it comes |
| [`test_captions.py`](test_captions.py) | Tests with a made-up OpenAI and a made-up room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and an OpenAI API key or another server with the OpenAI-style `/audio/transcriptions` (with `verbose_json`) and `/chat/completions`.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/translate-captions
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in two browser windows. In each, type the passcode, the same room name and a name, pick a language and click **Join**. Speak in one window and read the captions in the other. Change the language during the call: the next line comes in the new one.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_API_KEY` | required | For speech to text and the translations |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Another server with the same API |
| `OPENAI_STT_MODEL` | `whisper-1` | A model that returns the language with `verbose_json` |
| `OPENAI_CHAT_MODEL` | `gpt-4o-mini` | The model that translates |
| `CAPTION_LANGUAGES` | `en,ja,es,fr,de,zh,ko,pt` | The languages people may choose |
| `MAX_ROOMS` | `4` | Rooms with captions at the same time |
| `CAPTION_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To caption a room of your own application instead, run `python captioner.py <room>` with the same `.env`, and let your app send the language as below.

## How it works

1. **Joining.** The page posts the passcode, the room and a name to `POST /api/token`. The server checks them, signs a token with the API key secret (which never leaves the server) and starts a captioner in that room if it is not there yet. People may publish a camera and a microphone and send messages, which they need to tell the captioner their language. The captioner's token has `publish: false`.
2. **Choosing a language.** The page sends `{"language": "ja"}` on the topic `caption.language` with `to: ["captioner"]`, so only the captioner receives it: when it joins, when the captioner joins, and when the choice changes. The captioner keeps a table of identity and language, accepts only the languages in `CAPTION_LANGUAGES`, and drops people when they leave (`ParticipantLeft`). Messages sent while the captioner's message connection is not open yet are missed, so when it opens, the captioner asks everybody with `{"ask": "language"}` and the pages answer.
3. **Lines.** The captioner joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads each microphone on its own as 16-bit PCM at 16 kHz. A loudness check cuts it into lines at pauses, at most 12 seconds long. Each line goes to `/audio/transcriptions` without a `language` field and with `response_format: verbose_json`, so the model returns the language with the text.
4. **The line as it was said.** `rtc.send_transcript` sends it to everybody, with the speaker's identity and the language, in the documented `transcript` form.
5. **Translations.** For each language somebody reads, other than the language of the line, the captioner asks `/chat/completions` for one translation, all languages at the same time. It sends each one on the topic `caption.translation` with the same `segment`, addressed with `to` to the people who read that language, 16 identities per message at most. Nobody reading French means no French translation.
6. **On the page.** The page accepts captions only from the captioner's identity. It shows each line under the call and in the transcript, and when the translation with the same `segment` arrives, shows it with the line as said in smaller type below.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `translate-captions`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `translate-captions/render.yaml`. It asks for the secret, the passcode and the OpenAI key.

Run one instance: the captioners live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity and the name from the session, and allow only the rooms that person belongs to.
- **Cost follows the languages read.** Every line costs one transcription and one translation per language that somebody in the room reads. Offer the languages you need in `CAPTION_LANGUAGES`, and watch the usage of rooms with many languages.
- **Final lines only.** The captioner translates each line once, when the speaker pauses. Translating partial results would multiply the cost and make the captions jump.
- **Delay.** Captions follow the voice after the pause, the transcription and the translation. Short lines (`Lines.LONGEST`, `Lines.END` in [`captioner.py`](captioner.py)) keep them close.
- **Tell people.** The captioner is listed like any participant, with the name `Captions`. What people say goes to the speech server and the translation model you configured. Machine translation can be wrong; show the line as said next to it, as the page does.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| Lines come, translations never | The log says `no ... translation: ...`: check `OPENAI_CHAT_MODEL` and the key. A line in the language you read is not translated |
| Every line is translated, also those in your language | The speech model reports no language: use a model that returns it with `verbose_json` (`whisper-1` on OpenAI) |
| `no caption: ... 400 ...` | The speech model refuses `verbose_json`: use `whisper-1` or a server that supports it |
| No captions, and the log shows no `reads ...` lines | The page could not tell the captioner its language: reload the page; check that the token allows messages |
| `Captions are on in as many rooms ...` | Raise `MAX_ROOMS`, or wait until a room ends |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the cutting into lines, the language codes, the requests for a transcription (`verbose_json`, no `language`) and a translation, the table of readers (only offered languages, only from participants, a change, someone leaving), one line read in two other languages (the line for everybody, one translation per language, each to its readers only, none into the language spoken), 21 readers (16 identities per message) with a failed language, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
