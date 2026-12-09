# Voice agent with an ElevenLabs voice

A voice agent that speaks as a character with a voice from ElevenLabs. A Python program joins the room as a participant, turns what the caller says into text, streams an answer from a chat model, and sends each phrase to ElevenLabs' streaming endpoint with `output_format=pcm_24000`. The PCM is pushed into the agent's audio track as it arrives, each phrase is sent as a caption when it starts to play, and a message tells the page which character speaks. The recipe is `Agent._converse()` in [`agent.py`](agent.py) and `Voice.stream()` in [`voice.py`](voice.py).

**Status:** This example has not been tried with the real ElevenLabs or OpenAI API, nor on Railway or Render. It was tried against purpleUMe with made-up servers in their place: the agent joined, heard the caller, and its voice, captions and character reached the page. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の ElevenLabs・OpenAI の API では確かめていません。Railway・Render での動作もまだです。それぞれの代わりに偽のサーバーを使って purpleUMe につなぎ、エージェントが部屋に入って相手の声を聞き、声・字幕・キャラクターの名前がページに届くところまで確かめてあります。問題があれば Issue でお知らせください。

</details>

**Each conversation is two participants in an audio-only room: $0.03 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 3,300 conversation-hours a month during the beta. ElevenLabs bills the voice, and OpenAI (or the server you use) bills speech to text and the chat model. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The agent: joins the room with `purpleume.rtc`, cuts what it hears into utterances, speaks each phrase of the answer, sends its caption when it starts to play and the character's name when it starts to speak; stops when the caller talks over it |
| [`voice.py`](voice.py) | `POST /v1/text-to-speech/<voice_id>/stream?output_format=pcm_24000` with the model, the voice settings and the text spoken before, read as a stream |
| [`llm.py`](llm.py) | Speech to text (`/audio/transcriptions`), the streamed answer (`/chat/completions`) and `sentences()` |
| [`server.py`](server.py) | Serves the page, checks the passcode, picks a room for each conversation, signs the tokens and starts an agent there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the agent, shows the character, its state and the captions |
| [`test_agent.py`](test_agent.py) | Tests with a made-up ElevenLabs and OpenAI |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, an ElevenLabs API key with a voice, and an OpenAI API key (or another server with the OpenAI-style `/audio/transcriptions` and `/chat/completions`).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In ElevenLabs, create an API key, pick a voice from the library or one of your own, and copy its voice ID.
3. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/voice-elevenlabs
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `OPENAI_API_KEY`, `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID`. Then start the server:

   ```sh
   python server.py
   ```

5. Open http://localhost:3000, type the passcode and click **Start talking**. Use headphones, so that the agent does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | required | The key and the voice |
| `ELEVENLABS_MODEL` | `eleven_flash_v2_5` | The ElevenLabs model |
| `ELEVENLABS_STABILITY`, `ELEVENLABS_SIMILARITY` | `0.5`, `0.75` | The voice settings, between 0 and 1 |
| `ELEVENLABS_BASE_URL` | `https://api.elevenlabs.io` | Another address, such as a proxy |
| `OPENAI_API_KEY` | required | For speech to text and the chat model |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Another server with the same API |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | `gpt-4o-mini-transcribe`, `gpt-4o-mini` | What hears the caller and what writes the answer |
| `AGENT_NAME` | `Assistant` | The character's name in the room and on the page |
| `AGENT_LANGUAGE`, `AGENT_PROMPT` | empty | The language that is spoken (`en`, `ja`, ...) and instructions for the chat model, such as the character's manner |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Conversations at the same time |
| `PORT` | `3000` | The port of the page |

To send the agent into a room of your own application instead, run `python agent.py <room>` with the same `.env`.

## How it works

1. **A conversation.** The page posts the passcode to `POST /api/token`. The server checks it, picks a new room name (`voice-...`) and an identity (`guest-...`), signs the token with the API key secret (which never leaves the server) and starts an agent in that room. Both tokens make the room voice-only (`max_resolution="audio"`). The agent may publish a microphone track, subscribe and send messages; the page may publish a microphone and subscribe, but not send messages, so every caption on the page comes from the agent.
2. **Listening.** The agent joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads the caller's microphone as 16-bit PCM at 24 kHz. A loudness check cuts it into utterances, and each one goes to `/audio/transcriptions`.
3. **The answer, phrase by phrase.** The conversation goes to `/chat/completions` with `stream: true`. `sentences()` gives back each complete sentence as the model writes it, and keeps a short one together with the next.
4. **The voice.** Each phrase goes to `/v1/text-to-speech/<voice_id>/stream` with `output_format=pcm_24000`, the model, the voice settings, and the phrases of the same answer before it as `previous_text`, which keeps the intonation connected. The answer is 24 kHz 16-bit mono PCM, the rate of the agent's `rtc.AudioSource`, so nothing is decoded or resampled; it is pushed into the track as it arrives. One request is open at a time: the next phrase is requested when the previous one has arrived, while it is still playing.
5. **Captions and the character.** When the first sound of a phrase is pushed, `AudioSource.queued` says how long the sound before it takes to play; the caption is sent with `rtc.send_transcript` after that time. When an answer starts to play, the agent sends `{"name": "Mika"}` on the topic `agent.character`, and the page shows that character's picture. The state (`thinking`, `speaking`, `listening`) goes on the topic `agent.state`.
6. **Talking over the agent.** When the caller starts to speak, the agent cancels the answer, which closes the open streams to ElevenLabs and the chat model, cancels the captions of the phrases that were not played, and drops the queued sound (`AudioSource.clear()`). Only what the caller heard goes into the conversation.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `voice-elevenlabs`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `voice-elevenlabs/render.yaml`. It asks for the secret, the passcode and both keys.

Run one instance: the agents live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many conversations one person may start.
- **A voice belongs to a person.** Use a cloned voice only with the written consent of the person it comes from, and keep that consent with the voice ID. Tell callers that they talk to an AI agent, and do not let the agent read out arbitrary text that callers supply in that voice.
- **Choose the settings with real answers.** Stability changes how steady or expressive the voice is: a support agent usually wants it steadier, a game character more expressive. Try the replies your model writes, with numbers and names, before you choose.
- **Several characters in one room.** Run one agent per character, each with its own identity and voice ID, so that the page can tell them apart by participant. The identity is `IDENTITY` in [`agent.py`](agent.py); the page learns which identity to trust from `/api/token`.
- **Trace the usage.** Log which voice spoke in which room, so that the ElevenLabs usage can be traced back to conversations.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute. Check the terms of the voice you use, too.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `no answer: ElevenLabs: 401 ...` | Check `ELEVENLABS_API_KEY` |
| `no answer: ElevenLabs: 404 ...` or `400 ...voice...` | Check `ELEVENLABS_VOICE_ID`: the ID of a voice in your account, not its name |
| `no answer: ElevenLabs: 403 ...` mentioning the output format | Your ElevenLabs plan does not include that PCM format; check the formats of your plan |
| `no answer: chat: 401 ...` | Check `OPENAI_API_KEY` |
| The agent never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| The agent answers itself | Use headphones: it hears its own voice through your microphone |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings and the voice settings out of range, the cutting into utterances and into sentences, the streamed PCM (also when a sample is split across two pieces), the request to ElevenLabs (the path, `output_format`, the key header and `previous_text`), an error of ElevenLabs, a whole turn through made-up servers (the phrases spoken, `previous_text`, the character message, the states and the captions in order), an answer cut off by the caller, the grants of both tokens, the passcode and the HTTP answers. No request goes to purpleUMe, ElevenLabs or OpenAI.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
