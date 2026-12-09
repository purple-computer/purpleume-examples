# AI game master for a tabletop adventure

Up to four friends sit down at a virtual table and play a short adventure by voice. A Python program joins the room as the game master: it hears every player, collects what they said while it was busy, tells the next part of the story and speaks it. When an action could fail, the model asks for a dice roll; the dice are rolled by the program (not by the model), and every roll appears on all players' pages. The recipe is `Agent._narrate()` in [`agent.py`](agent.py) and `GameMaster.narrate()` in [`game.py`](game.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against a real model or speech service: its tests and our call through purpleUMe used a made-up OpenAI-compatible server. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の言語モデル・音声認識・音声合成での動作をまだ確かめていません。テストと purpleUMe での通話の確認には、OpenAI 互換の偽のサーバーを使いました。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**A full table is five participants (four players and the game master) in an audio-only room: $0.075 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 1,300 hours of full tables a month during the beta. The model and the speech requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`agent.py`](agent.py) | The game master in the room: joins with `purpleume.rtc`, hears every player's microphone, gathers their lines, tells the story, sends each roll to the table and speaks sentence by sentence |
| [`game.py`](game.py) | The scenario and the instructions, `POST /chat/completions` with the `roll_dice` tool, the rolling and the checks of what the model asked for |
| [`speech.py`](speech.py) | Speech to text and text to speech over the OpenAI-style `/audio/transcriptions` and `/audio/speech` |
| [`server.py`](server.py) | Serves the page, checks the passcode and the player's name, opens tables, seats at most four players at each, signs the tokens and starts a game master per table; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the table with `@purpleume/rtc`, publishes the microphone, plays the game master and the other players, shows the story, who is at the table and the dice |
| [`test_agent.py`](test_agent.py) | Tests with a made-up model and speech server and seeded dice |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions` (with tool calls), `/audio/transcriptions` and `/audio/speech`: a hosted provider, or servers of your own.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-game-master
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, the servers and the model names. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and your name, leave the table code empty and click **Sit down**. The game master introduces the adventure. Give the table code to a friend: they open the same page, type it, and sit down at your table. Use headphones, so that the game master does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY`, `OPENAI_CHAT_MODEL` | required (key: empty) | The model server, its key and the model's name there; the model must support tool calls |
| `SPEECH_BASE_URL`, `SPEECH_API_KEY` | the model server and its key | The speech server, when it is another one |
| `OPENAI_STT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text and text to speech, and the voice |
| `GAME_SCENARIO` | The Lantern Crypt | Your own adventure in a few sentences |
| `AGENT_LANGUAGE` | empty | The language the players speak (`en`, `ja`, ...) |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_CONVERSATIONS` | `4` | Tables at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `table-` | The beginning of the room names (the table codes) this server picks |
| `PORT` | `3000` | The port of the page |

To send the game master into a room of your own application instead, run `python agent.py <room>` with the same `.env`. Give your players tokens with a `name`: the game master calls them by it.

## How it works

1. **A table.** The page posts the passcode and the player's name to `POST /api/token`. Without a table code, the server picks a new room name (`table-...`), which is the code to share, and starts a game master there. With a code, it seats the player at that table, at most four players per table. Each player gets an identity (`player-...`) and a token with their `name`, signed with the API key secret (which never leaves the server). A new token later (when the SDK reconnects) is given only for a seat the server handed out. Every token makes the room voice-only (`max_resolution="audio"`). The game master may publish a microphone track, subscribe and send messages; players may publish a microphone and subscribe, but not send messages, so every roll on the page comes from the game master.
2. **Hearing everyone.** The game master joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads each player's microphone at the same time, each with its own loudness check. Each utterance goes to `/audio/transcriptions` and becomes a line `Name: words`, with the name from the player's token (`track.participant.name`).
3. **Turns at a table.** Lines that arrive while the game master thinks or speaks wait. After it finishes, it waits 0.6 seconds for a second player to finish too, then sends all waiting lines as one message. It does not stop when somebody talks over it, as people at a table often do.
4. **The dice.** The request carries the tool `roll_dice` (`sides`, `count`, `reason`, `player`). When the model calls it, `game.py` checks the arguments (only d4 to d20, one to four dice), rolls with `random.SystemRandom`, sends the roll to the room on the topic `game.roll`, and gives the result back to the model, which narrates it. At most three rounds of rolls per answer.
5. **Speaking.** The story is cut into sentences; each one is synthesised and pushed into an `rtc.AudioSource` while the next one is made. `rtc.send_agent_state` and `rtc.send_transcript` carry the state, the players' lines (with their identity as `speaker`) and the story. The page shows them only when they come from the game master's identity.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-game-master`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-game-master/render.yaml`. It asks for the same values.

Run one instance: the game masters and the seats live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in, and the table code is the invitation. In your application, take the player's name from their account, and decide on your server who may sit at which table.
- **Names reach the model.** A player's name is part of what the model reads. `check_name` allows only letters, digits, spaces and `.'-`, up to 24 characters, so a name cannot break the `Name: words` lines; take names from accounts you trust, and keep a check like it.
- **Echo.** Each player hears the game master and the others. With loudspeakers, the game master can hear its own voice through a player's microphone and answer it. Ask players to use headphones.
- **Content.** The model writes the story. Put the tone and limits you want in `PROMPT` and `GAME_SCENARIO`, and test them with your players' age group in mind.
- **Tell people that an AI listens.** The game master is listed like any participant. What players say goes to the speech and model servers you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `There is no such table` | The code is wrong, or the table ended: the game master leaves 30 seconds after the last player |
| `This table is full` | Four players sit there already: open a new table |
| `no answer: 400 ...tools...` | The model or server does not take tool calls: use one that does |
| `no answer: the model kept asking for rolls` | Make the instructions say when to stop rolling, or try another model |
| The game master never answers, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the settings, the cutting into utterances, the checks of the rolls the model asks for, two players speaking while the game master is busy (one request with both lines, a `roll_dice` call rolled with seeded dice, the `game.roll` message, the story and the captions), a model that keeps rolling, the tokens with names and grants, the names that are refused, a table of four with a fifth player refused, the new tokens for a seat and the HTTP answers. No request goes to purpleUMe, a model or a speech server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
