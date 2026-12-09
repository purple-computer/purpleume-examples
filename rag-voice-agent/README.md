# Voice agent that answers from your documents

A caller phones a bicycle rental shop from a web page and asks about prices, deposits, repairs or opening hours. A Python program joins the room as a participant, turns each question into text, finds the passages of the shop's documents that are closest to it, and lets a model answer from those passages only. The answer is spoken back, and the page shows which files and headings it came from. The documents are plain Markdown files in [`docs/`](docs/): replace them with yours. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Answerer.answer()` in [`knowledge.py`](knowledge.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against the real OpenAI API or another real embedding model: its tests and our call through purpleUMe used a made-up OpenAI-compatible server. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の OpenAI API や実際の埋め込みモデルでの動作をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**Each call is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 call-hours a month during the beta. The model, embedding and speech requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent in the room: joins with `purpleume.rtc`, cuts what it hears into utterances, asks the documents, speaks the answer sentence by sentence and sends its sources on the topic `agent.sources` |
| [`knowledge.py`](knowledge.py) | Reads `DOCS_DIR`, cuts the files into passages under their headings, embeds them with `/embeddings`, finds the closest passages to a question (cosine similarity, in memory) and asks `/chat/completions` with them |
| [`docs/`](docs/) | The made-up documents of Harbor Bikes |
| [`speech.py`](speech.py) | Speech to text and text to speech over the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Reads the documents once at start, serves the page, checks the passcode, picks a room for each call, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the captions and the sources |
| [`test_agent.py`](test_agent.py) | Tests with a made-up OpenAI-compatible server whose embeddings count words |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/embeddings`, `/chat/completions`, `/audio/transcriptions` and `/audio/speech`: OpenAI itself, or servers of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rag-voice-agent
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the key and the model names. Then start the server:

   ```sh
   python server.py
   ```

   The log says `read 10 passages from docs` when the documents are ready.

4. Open http://localhost:3000, type the passcode and click **Call**. Ask "How much is the deposit for an electric bike?", then something the documents do not cover: the agent says it does not know. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The model server and its key |
| `OPENAI_CHAT_MODEL`, `OPENAI_EMBEDDING_MODEL` | required | The model that answers and the embedding model |
| `DOCS_DIR` | `docs` | The folder of `.md` and `.txt` files, read once at start |
| `RAG_TOP_K` | `3` | Passages given to the model per question |
| `RAG_MIN_SCORE` | `0.3` | How close a passage must be (cosine similarity); depends on the embedding model |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the model server and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...) |
| `AGENT_PROMPT` | the shop's | Instructions for the model; the passages are added after them |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Calls at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `docs-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **The documents.** At start, the server reads every `.md` and `.txt` file under `DOCS_DIR`. Each heading starts a passage, and a long section is cut between paragraphs at about 800 characters. Every passage, with its heading in front, is embedded with `/embeddings` (64 at a time) and kept in memory with its vector. `/api/token` answers `503` until this is done.
2. **A call.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`docs-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price. The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption and source on the page comes from the agent.
3. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the caller's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions`.
4. **Retrieval.** The question is embedded, and the `RAG_TOP_K` passages with the highest cosine similarity above `RAG_MIN_SCORE` go into the system message, each with its file and heading. The instructions tell the model to answer only from them, and to say that it does not know otherwise. The last three turns go with it, so "and for a children's bike?" works.
5. **Speaking.** The answer is cut into sentences. Each one is synthesised and pushed into an `rtc.AudioSource` while the next one is made. When the caller talks over the agent, it cancels the request and drops the sound that was not sent yet (`AudioSource.clear()`).
6. **Messages to the page.** Before it speaks, the agent sends `{"sources": [{"file": "rentals.md", "heading": "Deposits"}, ...]}` on the topic `agent.sources`; an empty list means nothing in the documents was close enough. `rtc.send_transcript` carries the caller's words and the answer, and `rtc.send_agent_state` says `thinking` or `speaking`. The page trusts these messages only from the agent's identity.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `rag-voice-agent`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile), which copies `docs/` into the image, and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `rag-voice-agent/render.yaml`. It asks for the same values.

Run one instance: the agents live in the server's process. Every start embeds the documents again.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many calls one person may start.
- **Your documents.** Put only what callers may hear into `DOCS_DIR`: the model may repeat any passage. Write short sections with clear headings; a heading is part of what is embedded and what the page shows.
- **Many documents.** The vectors live in memory and every start embeds every passage. For more than a few thousand passages, or documents that change during the day, store the vectors in a database with vector search (pgvector, for example) and embed a file again only when it changes.
- **Tune the threshold.** `RAG_MIN_SCORE` depends on the embedding model. Ask questions that the documents answer and questions they do not, look at the scores, and set it between them.
- **Tell people that an agent listens.** The agent is listed like any participant, with the name `Harbor Bikes assistant`. What callers say goes to the speech and model servers you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `Reading the documents. Try again in a moment.` | Wait for `read ... passages` in the log |
| `The documents could not be read: No .md or .txt files in ...` | Check `DOCS_DIR`; it is relative to the folder of `server.py` |
| `The documents could not be read: Client error '404 ...embeddings'` | The server has no `/embeddings`, or `OPENAI_EMBEDDING_MODEL` is wrong |
| Sources show `none: not in the documents` for questions the documents answer | Lower `RAG_MIN_SCORE` |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret and a made-up OpenAI-compatible server on `127.0.0.1` whose embeddings count words: the settings, the cutting into passages (headings and long sections), the documents of the example, two questions through the agent (each finds its passage, the passage reaches the model in the system message, the sources reach the room, the second question carries the first turn), a question that nothing is close enough to, the server refusing calls until the documents are read, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
