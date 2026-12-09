# Action items from a meeting, with a Python participant

A Python program joins a meeting as a participant called `action-items` that publishes nothing. It receives every microphone as its own track and sends each utterance to the OpenAI-style `POST /audio/transcriptions`, so every line of the transcript has its speaker. Every two minutes with new lines, and once more at the end, it asks `POST /chat/completions` for the action items as JSON (task, owner, due date, the quote it comes from), checks the answer, and sends the list into the room on the topic `action-items`, where a meeting page can show it in a side panel. At the end it writes `action-items.json` and `transcript.txt`. The recipe is `ActionItems.refresh()` and `parse_items()` in [`action_items.py`](action_items.py).

**Status:** This example has not yet been tested on Railway or Render, and not with a real speech-to-text or chat API: the checks used a stand-in server that answers like `/audio/transcriptions` and `/chat/completions`, so how well a real model finds action items is not checked. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の文字起こし・チャットの API での動作をまだ確かめていません（確認には `/audio/transcriptions` と `/chat/completions` と同じ形で答える代わりのサーバーを使ったので、本物のモデルがどれだけ宿題を拾えるかは確かめていません）。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**The listener adds one participant to the room: $0.072 an hour in a 720p room, $0.015 an hour in an audio-only room.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,390 listener-hours a month in 720p rooms during the beta. Speech to text and the language model are billed by their provider. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`action_items.py`](action_items.py) | `run()` joins with `purpleume.rtc` and listens to each microphone; `refresh()` asks for the list and sends it; `parse_items()` checks the model's JSON; `fit_message()` keeps a list within one message; `finish()` writes the files |
| [`ai.py`](ai.py) | `POST /audio/transcriptions` with a WAV file of one utterance, and `POST /chat/completions` with `response_format: json_object` |
| [`server.py`](server.py) | `POST /api/action-items`, `POST /api/action-items/stop`, `GET /api/action-items`, the downloads, `GET /healthz` |
| [`test_action_items.py`](test_action_items.py) | Tests with a made-up AI server and a fake room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions` and `/chat/completions` (OpenAI, or a server of your own). Somebody has to talk in the room; the [quickstart](../quickstart/) publishes a microphone.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/meeting-action-items
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `HOST_PASSCODE` of at least 12 characters and `OPENAI_API_KEY`. `OPENAI_BASE_URL` and the two models are set for OpenAI; change them for another server. Start the server:

   ```sh
   python server.py
   ```

4. Start the [quickstart](../quickstart/) with the same API key, open http://localhost:3000 in two tabs and click **Join** in both. Send the listener into its room:

   ```sh
   curl -X POST -H "Authorization: Bearer $HOST_PASSCODE" -d '{"room":"quickstart"}' http://localhost:8080/api/action-items
   ```

5. Agree on something in both tabs ("I'll send the slides by Friday"). Every `ACTION_ITEMS_EVERY` seconds the tabs receive a `message` on the topic `action-items`:

   ```json
   {"final": false, "items": [{"task": "Send the slides", "owner": "Alice", "due": "Friday", "quote": "[00:42] I'll send the slides by Friday."}], "more": 0}
   ```

6. Stop it with `POST /api/action-items/stop` and the same body: the tabs get the last list with `"final": true`. `GET /api/action-items` lists the meetings, and `GET /api/action-items/<meeting>/action-items.json` and `.../transcript.txt` return the files, with the same `Authorization` header.

If nobody stops it, the listener leaves 30 seconds after the last person and writes the files then. For one room without the server, run `python action_items.py <room>`.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the listener's token on this server |
| `HOST_PASSCODE` | required | 12 or more characters; the Bearer token of every `/api` route |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The AI server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | required | The speech-to-text model and the model that finds the action items |
| `ACTION_ITEMS_JSON_MODE` | `true` | Sends `response_format: {"type": "json_object"}`; set `false` for a server that refuses it |
| `ACTION_ITEMS_LANGUAGE` | empty | The language spoken (`en`, `ja`, ...); empty: the server detects it |
| `ACTION_ITEMS_EVERY` | `120` | Seconds between two lists while the meeting goes on, 10 or more |
| `ACTION_ITEMS_DIR` | `action-items` | Where the files go (`/data/action-items` in the image) |
| `ACTION_ITEMS_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_RESOLUTION` | `720p` | The rooms' maximum resolution, the same as in everyone else's tokens |
| `MAX_ROOMS` | `10` | Rooms with a listener at the same time |
| `PORT` | `8080` | The port of the server |

## How it works

1. **Token.** The listener's token is signed on the server with `AccessToken(secret).mint(...)`, identity `action-items`, and the grants written out: `Grants(publish=False, subscribe=True, message=True)`. It joins with `rtc.connect(token, subscribe="audio", messages=True, on_event=..., get_token=...)`.
2. **Lines with speakers.** Each microphone track is read with `track.stream(16000)` and cut into utterances by loudness; each utterance goes to `/audio/transcriptions` and becomes a line with the speaker's name and the time it began. The line also goes into the room as a caption (`rtc.send_transcript`).
3. **The list.** `refresh()` sends the names of the speakers and the transcript so far (the most recent 30,000 characters) to `/chat/completions` with a prompt that asks for `{"items": [{"task", "owner", "due", "quote"}]}` and `response_format: json_object`. It skips the request when nothing new was said.
4. **Checking the answer.** `parse_items()` reads the JSON (also inside a code block), drops items without a task, cuts long fields, and sets an owner who did not speak in the meeting to `null`, so a made-up name never reaches the list.
5. **Into the room.** The list goes to everyone on the topic `action-items` as `{"final", "items", "more"}`. A message holds 4,096 bytes; `fit_message()` sends as many items as fit and counts the rest in `more`. Right after joining, the message connection can still answer `not_connected`; `send_again()` tries again for a few seconds.
6. **The end.** On stop, after 30 seconds alone, or when the room ends, `finish()` waits for the last utterances, makes the final list from the whole meeting, sends it with `"final": true` to whoever is still there, and writes `action-items.json`, `transcript.txt` and `meeting.json`.

### Show the list in your app

```js
room.on('message', ({ topic, payload, from }) => {
  if (topic !== 'action-items' || from?.identity !== 'action-items') return;
  const { items, final, more } = JSON.parse(payload);
  renderActionItems(items, { final, more }); // replace the panel with the latest list
});
```

Give the people's tokens `message: false`, or check `from.identity` as above, so that only the listener's lists are shown.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `meeting-action-items`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and add a volume at `/data` to keep the files across deploys.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `meeting-action-items/render.yaml`. It asks for the same values. Add a disk at `/data` to keep the files.

Run one instance: the listeners live in the server's process.

## Before you go live

- **Tell people it listens.** The listener is in the participant list with the name `Action items`. Say in the call that the meeting is transcribed. What people say goes to the AI server you configured.
- **Sign-in.** `HOST_PASSCODE` stands in for your sign-in. In your application, let only the meeting's host start and stop the listener, and only the people who attended read the lists.
- **Let the host correct the list.** A model can miss an item or word a task differently from what was agreed. The `quote` of each item lets people check it; show the final list to the host before it goes to your task tool.
- **The cost of a round.** Each round sends the transcript so far. Raise `ACTION_ITEMS_EVERY` for long meetings, or send only the lines since the last round together with the last list.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or the API's answer | Add the variable to `.env` or the service's variables and restart |
| `401 Send Authorization: Bearer <HOST_PASSCODE>` | Send the `HOST_PASSCODE` of the server |
| `no action items this time: /chat/completions: 400 ...response_format...` | The server refuses JSON mode: set `ACTION_ITEMS_JSON_MODE=false` |
| `the model did not answer with JSON` | Use a model that follows instructions for JSON, or turn `ACTION_ITEMS_JSON_MODE` on |
| Owners are always `null` | The model wrote other names than the speakers'; the names come from the participants' names in their tokens |
| The meeting's status is `empty` | Nothing was heard: speak louder, or lower `ACTION_ITEMS_VAD_LEVEL` |
| `room_resolution_mismatch` | The room was opened with another maximum resolution; set `MAX_RESOLUTION` to the one in the other tokens |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
pip install -r requirements-dev.txt
pytest
```

runs the tests with a made-up secret: the settings, the listener's grants, the checking of the model's JSON (a missing task, an owner who did not speak, a code block, an answer that is not JSON), a long list cut to one message, an utterance of a fake track through a made-up AI server to a running list and a final list in the room (with a first message refused as `not_connected`), no request when nothing new was said, a meeting where nobody spoke, the passcode and the HTTP answers. No request goes to purpleUMe or an AI server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
