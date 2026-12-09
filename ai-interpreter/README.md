# AI interpreter: captions and speech in each listener's language

Two to four people who speak different languages talk in one room. Each picks their language when they join. A Python program joins as the interpreter: it hears every microphone, writes down each utterance in the speaker's language, translates it into the language of every other listener, and sends each person the caption in their own language only. When the person who opens the session asks for it, the interpreter also speaks the translations. The recipe is `Agent._interpret()` in [`agent.py`](agent.py) and `Translator.translate()` in [`translate.py`](translate.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against a real model or speech service: its tests and our call through purpleUMe used a made-up OpenAI-compatible server. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の言語モデル・音声認識・音声合成での動作をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Two people with the interpreter are three participants in an audio-only room: $0.045 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 2,200 hours of such conversations a month during the beta. The model and the speech requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The interpreter in the room: joins with `purpleume.rtc`, reads each person's language from their token, hears every microphone, sends each caption only to the people who read that language, and speaks the translations when asked to |
| [`translate.py`](translate.py) | The languages, and `POST /chat/completions` that translates the last line with the conversation so far as context |
| [`speech.py`](speech.py) | Speech to text in the speaker's language, and text to speech with a voice per language, over the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves the page, checks the passcode, the name and the language, opens sessions, adds at most four people to each, signs the tokens (with the language in their metadata) and starts an interpreter per session; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins with `@purpleume/rtc`, publishes the microphone, plays the others, shows the captions in this person's language, and mutes the interpreter on request |
| [`test_agent.py`](test_agent.py) | Tests with a made-up model and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions`, `/audio/transcriptions` (a multilingual model) and `/audio/speech`: a hosted provider, or servers of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-interpreter
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the servers and the model names. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and your name, pick your language, leave the session code empty and click **Join**. Tick **Also speak the translations** first if you want to hear them. Give the session code to the other person: they open the same page, pick their language and join with the code. Use headphones.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The model server, its key and the model that translates |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the model server and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | A multilingual speech-to-text model, the text-to-speech model, and the voice |
| `OPENAI_TTS_VOICES` | empty | A voice per language, `ja=jf_alpha,zh=zf_xiaobei`, for servers whose voices speak one language each |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Sessions at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `interp-` | The beginning of the room names (the session codes) this server picks |
| `PORT` | `3000` | The port of the page |

To send the interpreter into a room of your own application instead, run `python agent.py <room>` (add `--voice` to speak the translations) with the same `.env`. Put each person's language into their token's metadata as `{"language": "ja"}`; people without it are not interpreted.

## How it works

1. **A session.** The page posts the passcode, a name and a language to `POST /api/token`. Without a session code, the server picks a new room name (`interp-...`), which is the code to share, and starts an interpreter there; the person who opens it decides whether translations are also spoken. With a code, it adds the person to that session, at most four people. Each person gets an identity (`person-...`) and a token with their `name` and `metadata` `{"language": "ja"}`, signed with the API key secret (which never leaves the server). A new token later (when the SDK reconnects) keeps the name and language the server recorded. Every token makes the room voice-only (`max_resolution="audio"`). The interpreter may publish a microphone track, subscribe and send messages; people may publish a microphone and subscribe, but not send messages.
2. **Hearing everyone.** The interpreter joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads every microphone at the same time, each with its own loudness check. The speaker's language comes from `track.participant.metadata`, and it is given to `/audio/transcriptions` as `language`, so the model does not have to guess it from a short utterance.
3. **Translating.** For each language that somebody else in the room reads (`room.participants` and their metadata), one `/chat/completions` request translates the line, with the last six lines of the conversation as context. Utterances are handled one at a time, in the order they ended.
4. **Captions to the right people.** `rtc.send_transcript(..., speaker=identity, language=..., to=[...])` sends the words as said to the people who read the speaker's language, and each translation only to the people who read that language. The page sets the `lang` attribute of each line, so each script gets its font.
5. **Speech.** In a session with spoken translations, each translation is synthesised with the voice for its language and pushed into an `rtc.AudioSource`. Everybody hears the interpreter's one track, so the page has **Hear the interpreter** to mute it locally.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-interpreter`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-interpreter/render.yaml`. It asks for the same values.

Run one instance: the interpreters and the sessions live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in, and the session code is the invitation. In your application, take the name and the language from the person's account, and decide on your server who may join which session.
- **Delay.** A caption appears after the speaker pauses, plus one transcription and one translation; a spoken translation adds the synthesis and the time to play it. Measure with your models, and tell people to speak in short turns.
- **Mistakes.** Machine translation gets names, numbers and domain words wrong at times. For medical, legal or contract conversations, have a qualified interpreter, and show the original words next to the translation.
- **More than two languages.** Each extra language is another translation request per utterance and, with speech, more audio for everybody to sit through. Captions scale better than voice.
- **Tell people that an AI listens.** The interpreter is listed like any participant, with the name `Interpreter`. What people say goes to the speech and model servers you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licences of the voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `There is no such session` | The code is wrong, or the session ended: the interpreter leaves 30 seconds after the last person |
| You see your own words but never the others' | The other person has not spoken yet, or picked the same language as you (then nothing is translated) |
| `... has no language in its token: not interpreted` | A participant joined with a token without `{"language": ...}` in its metadata |
| `not interpreted: 404 ...` | Check `OPENAI_BASE_URL` (up to and including `/v1`) and `OPENAI_CHAT_MODEL` |
| Spoken translations in the wrong accent | Add a voice for that language to `OPENAI_TTS_VOICES` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings and the voices per language, the language in the token metadata, one speaker of English with listeners of Japanese and Chinese (the language given to speech to text, the captions and who receives each one, the context of the second translation), the spoken translations with the voice of each language, an error of the servers, the tokens with their metadata and grants, the checks of the name and language, a session of four with a fifth refused, the new token that keeps the language, and the HTTP answers. No request goes to purpleUMe, a model or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
