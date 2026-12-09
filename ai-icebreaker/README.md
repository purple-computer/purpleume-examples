# AI icebreakers for a random video chat

Two strangers matched in a random video chat often stall after hello. This example pairs visitors, and for each pair a Python participant called `icebreaker` joins the room with [`purpleume.rtc`](https://pypi.org/project/purpleume/). It publishes nothing and turns no speech into text: it only measures how loud the two microphones are. After a few seconds in which nobody talks, it sends a short prompt as a room message, and both pages show it as a card with **Next prompt**, **Good** and **Not for us**. Prompts come from your own lists, or from a language model that sees only the interests the two people picked.

**The icebreaker adds one participant to each pair's room: at 720p that is $0.072 an hour.** A pair with its icebreaker costs $0.216 an hour, so on the Free plan the $50 free allowance of each billing period and the $50 beta credit cover about 460 hours of pair calls a month during the beta. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`icebreaker.py`](icebreaker.py) | The participant: joins with `publish=False`, reads every microphone's level, `Pacer` decides when a silence calls for a prompt, sends cards on the `icebreaker` topic, answers **Next**, writes the thumbs to `votes.jsonl` |
| [`prompts.py`](prompts.py) | The prompt lists per interest, the topic filter, and `Generator` for `ICEBREAKER_MODE=llm` (OpenAI-style `/chat/completions`) |
| [`server.py`](server.py) | Serves the page, pairs visitors first come first served, signs their tokens, and starts an icebreaker for each pair; `GET /healthz` |
| [`public/app.js`](public/app.js) | Finds a partner, joins with `@purpleume/rtc`, keeps the icebreaker out of the video grid, shows the cards and sends Next and the thumbs to the icebreaker only |
| [`test_icebreaker.py`](test_icebreaker.py) | Tests of the pacing, the cards and votes, the filter, the language model with a fake server, the tokens, the pairing and the HTTP answers |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages in a virtual environment and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-icebreaker
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Type a name in each, tick an interest or two, and click **Find someone**. The two windows are paired and see each other. Use headphones or mute the speakers, or the two windows will feed back.
5. Stop talking, or click **Mute microphone** in both windows. Eight seconds later a card appears in both. Click **Next prompt** for another one, or **Good** to record that it worked.

### Let a language model write the prompts

Set `ICEBREAKER_MODE=llm` in `.env`, with `OPENAI_BASE_URL` (up to and including the version, for example `http://127.0.0.1:8000/v1`), `OPENAI_CHAT_MODEL` and, if the server needs one, `OPENAI_API_KEY`. Any server that offers the OpenAI-style `/chat/completions` works. The model gets the shared interests and the prompts already used in this call, nothing else. Its answer goes through the same filter as the lists; when it is refused or the request fails, a prompt from the lists is used.

### On Railway or Render

- **Railway.** Create a service from this repository with the root directory `ai-icebreaker`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-icebreaker/render.yaml`. It asks for the secret.

Run one instance: the queue that pairs people lives in the process.

## How it works

1. **Pairing.** `POST /api/match` with a name and interests returns a ticket, a random value only this visitor has. The page polls `POST /api/poll` with it every second. The second visitor completes the pair: the server picks the room name and an identity for each, and starts the icebreaker with the interests both picked (or all of them, when they share none).
2. **Tokens.** Polling a matched ticket returns a token for that room and identity, with `publish`, `subscribe`, the camera and microphone sources and `message: true`, so the page can send **Next** and the thumbs. The page passes the same request as `getToken`, so a reconnect gets a fresh token for the same identity.
3. **The icebreaker joins.** Its token has `Grants(publish=False, subscribe=True, sources=[], message=True)`. It joins with `rtc.connect(token, subscribe="audio", messages=True, on_event=..., on_message=...)`. Each `TrackSubscribed` with a `RemoteAudioTrack` starts a task that reads `track.stream(16000)` and hands every 20 ms chunk to `Pacer.heard`, which keeps only the time of the last loud chunk (RMS above `ICEBREAKER_LEVEL`). Nothing is stored and nothing is transcribed.
4. **A silence.** Once both people are in the room and sound has arrived, the icebreaker checks every second: no microphone loud for `ICEBREAKER_SILENCE` seconds (8), at least `ICEBREAKER_MIN_GAP` seconds (30) since its last card, and fewer than `ICEBREAKER_MAX_PROMPTS` (6) cards in this call. A muted microphone sends nothing, which counts as quiet. Then it picks a prompt for the shared interests that was not used yet, and sends `{"id", "text"}` with `room.send_message(..., topic="icebreaker")`.
5. **The card.** The page shows a message on the `icebreaker` topic only when `from.identity` is the icebreaker's, because anyone with the message grant could send that topic. The text is put in the page as text, never as HTML. The icebreaker is a participant without tracks, and the page leaves it out of the grid.
6. **Next and the thumbs.** **Next prompt** sends `icebreaker.next` and the thumbs send `icebreaker.vote`, both with `to: ['icebreaker']`, so the partner's page does not receive them. The icebreaker answers Next at once (at most one every 3 seconds, within the cap) and appends each vote for a prompt it sent to `votes.jsonl`.
7. **Leaving.** When fewer than two people have been in the room for 10 seconds, or nobody came within a minute, the icebreaker leaves. A room ends when its last participant has left.

## Before you go live

- **Tell people.** Say on the page that a program joins each chat to suggest topics, that it measures only how loud the microphones are, and that it sees no video. It is listed as a participant like anyone else.
- **Your audience.** The filter in `prompts.py` blocks words such as age, salary, religion and appearance. Keep a list that fits your users and their languages, and review what the language model produces before you switch it on for everyone. Never base a prompt on what the other person looks like.
- **Safety of the chat itself.** A random chat needs reporting, blocking and moderation of video; see the [random-chat](../random-chat/) example. The icebreaker only helps a conversation along.
- **Scale.** The pairing queue and the icebreakers live in one process. Each icebreaker decodes two audio tracks, so measure how many pairs one process carries on your machine; past that, keep the queue in Redis and run icebreakers in workers that take rooms from a queue.
- **Votes.** `votes.jsonl` is a local file; in a container it is lost at a redeploy. Write the votes to your database to learn which prompts work.
- **Room size.** The icebreaker takes a place in the room: a pair's room holds three participants.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` in the console | Add it to `.env` or to the service's variables and restart |
| `PURPLEUME_API_SECRET is not a complete API key secret` | Copy the whole secret, `pum_sk_` included |
| The page stays on **Waiting for someone to talk to...** | Open a second window (a private one, or another browser) and click **Find someone** there too |
| No card appears | Somebody is still making sound: the microphones count as talking above `ICEBREAKER_LEVEL`. Mute both, or raise the level |
| Cards appear while you talk | Lower `ICEBREAKER_LEVEL` (a quiet microphone), or raise `ICEBREAKER_SILENCE` |
| **Next prompt** does nothing | Within 3 seconds of the last card, or the cap of prompts per call is reached |
| `prompt not sent: rate_limited` in the console | Too many messages in the room at once; the next silence tries again |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: when a silence calls for a prompt (loud and quiet sound, no prompt before any sound arrives, the gap and the cap, Next), the watch loop with a fake room (a silence, Next, leaving when the pair has gone, giving up when nobody comes), the cards and the votes, the topic filter and the lists, the language model against a fake server (a good answer, a filtered one, a failed request), the settings, the icebreaker's and the pair's grants, the pairing queue, and the HTTP answers of a real server on a free port. No request goes to purpleUMe.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
