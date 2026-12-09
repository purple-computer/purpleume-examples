# Voice agent with Qwen behind an OpenAI-compatible API

A shop assistant that customers talk to in English, Japanese or Chinese. A Python program joins the room as a participant, transcribes each utterance with a multilingual speech model that also says which language was spoken, sends the conversation to a Qwen model through any OpenAI-compatible `/chat/completions` (a hosted provider, or vLLM on your own GPU), and speaks the answer with a voice of that language. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Qwen.chat()` in [`qwen.py`](qwen.py).

**Status:** This example has not yet been tested on Railway or Render. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. The Qwen endpoint and the speech server are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, follows the customer's language, streams the answer and speaks each sentence with that language's voice |
| [`qwen.py`](qwen.py) | `POST /chat/completions` with `stream: true`; thinking turned off, and reasoning text kept out of what is spoken; `sentences()` |
| [`speech.py`](speech.py) | Speech to text with `response_format: verbose_json` (text and language) and text to speech with a voice per language |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions in their language and the language the agent answers in |
| [`test_agent.py`](test_agent.py) | Tests with a made-up Qwen endpoint and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and:

- **A Qwen endpoint** with the OpenAI-style `/chat/completions`: a hosted provider that serves Qwen models, or vLLM on your GPU (`vllm serve Qwen/Qwen3-8B` answers at `http://127.0.0.1:8000/v1`). Note its base URL, the model's name there and the key.
- **A speech server** with the OpenAI-style `/audio/transcriptions` and `/audio/speech`, for example [Speaches](https://github.com/speaches-ai/speaches) with a multilingual Whisper model and Kokoro voices for English, Japanese and Chinese.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/agent-qwen
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the Qwen endpoint and the speech server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and click **Start talking**. Ask something in English, then in Japanese or Chinese: the answer and its voice follow. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The Qwen endpoint, its key and the model's name there |
| `QWEN_DISABLE_THINKING` | `true` | Sends `chat_template_kwargs: {"enable_thinking": false}`; set `false` for a server that refuses fields it does not know |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time; more are refused until one ends |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the Qwen endpoint and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL` | required | The models for speech to text and text to speech |
| `OPENAI_TTS_VOICES` | required | A voice per language, `en=af_heart,ja=jf_alpha,zh=zf_xiaobei`; the first is the default |
| `AGENT_PROMPT` | empty | Instructions for the model instead of the shop assistant's |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`qwen-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the customer's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances.
3. **The language of each turn.** Each utterance goes to `/audio/transcriptions` without a `language` field and with `response_format: verbose_json`, so the model detects the language and returns it with the text (`japanese` or `ja`; `language_code()` turns both into `ja`). The voice of the answer is the one listed for that language in `OPENAI_TTS_VOICES`. When the language changes, the agent sends `{"language": "ja"}` on the topic `agent.language`, and the page switches its label.
4. **Asking Qwen.** The conversation goes to `/chat/completions` with `stream: true` and a system prompt that tells the model to answer in the language of the customer's last message, briefly and without markup. Qwen3 models write their reasoning first unless told not to: with `QWEN_DISABLE_THINKING=true` the request carries `chat_template_kwargs: {"enable_thinking": false}`, which vLLM and SGLang pass to the model's chat template. Whatever reasoning still arrives is never spoken: `delta.reasoning_content` is ignored, and `ThinkFilter` drops `<think>...</think>` from the content, also when a tag is split across two pieces.
5. **Speaking.** `sentences()` joins the streamed pieces and gives back each complete sentence (`.`, `!`, `?`, and `。！？`). Each one is synthesised with the chosen voice and pushed into an `rtc.AudioSource` while the next one is made. When the customer talks over the agent, it cancels the answer, which closes the stream to the endpoint, and drops the sound that was not sent yet (`AudioSource.clear()`).
6. **Captions.** `rtc.send_transcript` carries the customer's words and the answer as it grows, each with its `language`. The page sets the `lang` attribute of each line, so Japanese and Chinese get their own fonts.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `agent-qwen`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `agent-qwen/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. With vLLM on your own GPU, the endpoint must be reachable from the service: keep it on a private network, or behind a proxy that checks the key (`vllm serve --api-key`).

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **Test the exact server.** OpenAI-compatible servers differ: which fields they accept (some refuse `chat_template_kwargs`), how they send errors, and whether reasoning arrives in its own field. Try the server you deploy, with the model you deploy.
- **Measure the first word.** Measure the time from the end of an utterance to the first spoken word on each option. On vLLM, set `--max-num-seqs` to the number of conversations you want per GPU and `MAX_CONVERSATIONS` to match.
- **Languages that change mid-sentence.** The agent follows the language the speech model detected for the last utterance. If your customers mix languages, decide whether the assistant should stay in the language the conversation started in, and say so in `AGENT_PROMPT`.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Shop assistant`. What customers say goes to the speech server and the Qwen endpoint you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the licence of the Qwen model and of the voices, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: 400 ...chat_template_kwargs...` | The server refuses the field: set `QWEN_DISABLE_THINKING=false` |
| `no answer: 404 ...` from `/chat/completions` | Check `OPENAI_CHAT_MODEL`: it is the provider's name of the model, which differs between providers |
| The agent answers in the wrong language | The speech model reports no language: use a multilingual model and a server that supports `verbose_json` |
| Japanese or Chinese answers in an English voice | Add a voice for that language to `OPENAI_TTS_VOICES` |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings (one server or two, the voices, the thinking switch), the language codes, the streamed answer with reasoning in its own field and in `<think>` tags split across pieces, an error of the endpoint, the cutting into sentences, two turns in English and Japanese through made-up servers (the voice, the `agent.language` message and the captions' language), the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, a Qwen endpoint or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
