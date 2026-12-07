# Python voice agent: a program that listens and talks back

A Python program joins a room as a participant, listens to the person in it and answers with its voice. A small web page lets you join the same room and talk to it.

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances and speaks the answer |
| [`llm.py`](llm.py) | Speech to text, a chat completion and text to speech over an OpenAI-style HTTP API, for `AGENT_MODE=llm` |
| [`server.py`](server.py) | Serves the page, signs connection tokens, and sends the agent into the room |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent and shows what it is doing |

The agent has two modes:

| `AGENT_MODE` | What the agent does |
| --- | --- |
| `echo` (default) | Says back what it heard, half a second after you stop. Needs no other service |
| `llm` | Turns your speech into text, asks a language model for an answer and speaks it, with any server that offers the OpenAI-style API |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/python-voice-agent
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, click **Join** and say something. When you stop, the agent says it back. Use headphones, so that the agent does not hear itself.

### Talk to a language model

Set `AGENT_MODE=llm` in `.env` and fill in the server to use. Any server that offers `/audio/transcriptions`, `/chat/completions` and `/audio/speech` in the OpenAI style works, a hosted one or one on your own machine.

| Variable | |
| --- | --- |
| `OPENAI_BASE_URL` | The address of the API, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | The key of that server. Leave it empty for a server that needs none |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | The models for speech to text, the answer and text to speech, and the voice. The names depend on the server |
| `AGENT_LANGUAGE` | Optional: the language that is spoken (`en`, `ja`, ...) |
| `AGENT_PROMPT` | Optional: instructions for the language model |

The agent checks these when it starts and names any that are missing. Everything that is said to the agent is sent to that server.

### Send the agent into a room of your own

```sh
python agent.py my-room
```

The agent joins `my-room` with the same token and leaves when it has been alone there for 20 seconds. It reads the same `.env`.

## How it works

1. The page asks the server for a token. The server signs it with the API key secret, which never leaves the server, and decides the identity (`guest-...`). It also starts the agent in the same room unless the agent is already there.
2. The agent is just another participant. The server signs a token for it too, with the identity `agent`, and the agent joins with `rtc.connect(token, subscribe="audio", messages=True)`. Its grants are written out: it may publish a microphone track (its voice), subscribe (to hear you) and send messages (what it is doing). The page's token may publish a microphone and subscribe, but not send messages. Both tokens make the room voice-only (`max_resolution="audio"`), whose participant minutes have a lower price.
3. The agent listens to the first microphone in the room as 16-bit PCM at 24 kHz. A simple loudness check cuts the sound into utterances: speech starts when a few 20 ms chunks in a row are loud, and ends after 0.7 seconds of quiet.
4. It answers each utterance. In `echo` mode the answer is the sound itself. In `llm` mode it is three requests: the speech becomes text, the text goes to the language model with the conversation so far, and the answer becomes speech. The agent pushes the sound into an `rtc.AudioSource`, which sends it at the speed it is played.
5. If you speak again before the agent answers, it waits and answers everything together. If you speak while it talks, it stops: it cancels the answer and drops the sound that was not sent yet (`AudioSource.clear()`).
6. The agent sends `listening`, `thinking` or `speaking` on the topic `agent.state`, and in `llm` mode what was said on the topic `transcript`. The page shows these messages only when they come from the agent's identity, because any participant who may send messages can use any topic.
7. The agent leaves when it has been alone in the room for 20 seconds. Its minutes count like those of any participant.

## Before you use it in your application

`/token` gives a token to anyone who asks, so this server listens on your computer only, and `/token` also refuses requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach `/token` could join your room and start the agent, on your bill. In your application, check who is signed in and decide the room and the identity on the server, and start the agent from there.

- **Tell people that an agent listens.** The agent is listed like any participant; give it a name that says what it is. In `llm` mode, what people say goes to the speech and language model servers you configured.
- **One agent hears one person.** It listens to the first microphone (or to `AGENT_LISTEN_TO`) and to the next one when that track ends. For a meeting, run one agent per person or mix the sound yourself.
- **The loudness check is minimal.** It works in a quiet room with headphones. For noisy rooms and faster answers, use a voice activity detection model and streaming speech recognition and synthesis, and start speaking before the whole answer is synthesised.
- **Keep the event loop free.** The agent must send 20 ms of sound every 20 ms. Run speech models in other threads or processes, as `llm.py` does with decoding. One Python process carries about 15 rooms with a speaking agent each, depending on the machine.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components such as x264 and x265. If you distribute a product that includes them, such as an app, a device or a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `unauthorized` | Check that `.env` has the complete secret and that the key has not been revoked |
| `device_permission_denied` | Allow the microphone for `localhost` in the browser |
| The agent never answers, and the console shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` in `.env` (the default is 500) |
| The agent answers noise, or talks to itself | Use headphones, or raise `AGENT_VAD_LEVEL` |
| `no answer: ...` in `llm` mode | The speech or language model server refused a request: check `OPENAI_BASE_URL`, the key and the model names |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
python -m unittest
```

runs the tests of the utterance detector, the configuration, the tokens and their grants, the local-only check, the audio conversion and the three requests of `llm.py` against a made-up server. They use no network and no key.

More: [Join from Go and Python](https://purpleume.com/docs/join-from-server/), [Python SDK](https://github.com/purple-computer/purpleume-python-sdk#take-part-in-rooms-ai-agents), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
