# AI quiz host for a live show

A quiz night in one room: a few contestants on camera, an audience watching, a producer, and a host that is a voice. A Python program joins the room as the host. For each question it sends the question card, reads the question and the four choices aloud, opens answering, and closes it when the time is up. Contestants answer with a room message; the host counts the score in code and asks the language model only for a line about the numbers it gives it. The producer can pause the show, skip a question or add ten seconds. The recipe is `Show.ask()` in [`host.py`](host.py).

**Status:** This example has not been tried with a real language model or speech API: the tests and a live show in a purpleUMe room used a made-up server that answers like the OpenAI-style API. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の言語モデル・音声合成の API では確かめていません。テストと purpleUMe のルームでの実際の番組は、OpenAI 形式の API と同じ形で答える偽物のサーバーで確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Everyone in the show, the host and the producer included, is a participant in a 720p room: $0.072 an hour each.** A show with three contestants, five viewers, the producer and the host costs $0.72 an hour, so on the Free plan the $50 free allowance of each billing period and the $50 beta credit cover about 135 show-hours a month during the beta. The Free plan allows ten participants in a room. The language model and speech server is billed by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`host.py`](host.py) | The host: joins with `purpleume.rtc` without subscribing to anything, runs the show question by question (`Show.ask()`), takes the contestants' answers and the producer's controls from messages, counts the scores (`Scores`), and writes the results |
| [`questions.json`](questions.json) | The questions of the show, each with four choices and the index of the right one |
| [`llm.py`](llm.py) | Chat completions for the host's line and text to speech over the OpenAI-style HTTP API |
| [`voice.py`](voice.py) | Sends a message again while messages are not open yet, and reads `.env` |
| [`server.py`](server.py) | Serves the page, checks the passcode of each role, signs the tokens with the grants of that role, and starts the host when the producer asks; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the show with `@purpleume/rtc`: contestants publish the camera and the microphone and answer, the audience watches, the producer starts, pauses, skips and adds time; everyone sees the card, the countdown and the scores |
| [`test_host.py`](test_host.py) | Tests with a made-up language model and speech server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/chat/completions` and `/audio/speech`: a hosted one, or one on your own machine. The host hears nobody, so it needs no speech-to-text model.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-quiz-host
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, the three passcodes (at least 12 characters each) and the language model and speech server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000 in three windows (private windows or other browsers): join as a contestant with a name in two of them, and as the producer in the third. When the contestants are in, the producer clicks **Start the show**. Use headphones, or mute all but one window.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `HOST_PASSCODE`, `CONTESTANT_PASSCODE`, `AUDIENCE_PASSCODE` | required | At least 12 characters each; they stand in for your sign-in. `HOST_PASSCODE` is the producer's, and starts the host |
| `OPENAI_BASE_URL` | required | The address of the API, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | empty | The key of that server. Leave it empty for a server that needs none |
| `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for the host's lines and for text to speech, and the voice |
| `QUIZ_ROOM` | `quiz-night` | The room of the show |
| `QUIZ_SECONDS` | `15` | Seconds to answer each question, 5 to 120 |
| `QUIZ_QUESTIONS_FILE` | `questions.json` | The questions |
| `QUIZ_RESULTS_FILE` | `results.jsonl` | Where the scores of each show are appended |
| `PORT` | `3000` | The port of the page |

To run the host in a room of your own application instead, run `python host.py <room>` with the same `.env`.

## How it works

1. **Roles.** The page posts the role, the name and the passcode to `POST /api/token`. The server checks the passcode of that role and signs a token for the show's room with the grants of the role: a contestant may publish the camera and the microphone and send messages (the answers); the audience may only subscribe (`publish: false`, receiving messages needs no grant); the producer may subscribe and send messages (the controls). Each person gets an identity (`contestant-...`, `viewer-...`, `producer`) and a key that renews the token when the SDK reconnects, because the passcode is shared.
2. **The host joins.** The producer's **Start the show** posts to `POST /api/start`, and the server starts the host unless it is on already. Its token may publish a microphone and send messages but not subscribe, and it joins with `rtc.connect(token, subscribe="none", messages=True, on_message=...)`: it needs to see and hear nobody.
3. **A question.** `Show.ask()` sends the card on `quiz.question` (the text and the choices, never the answer), reads the question and the choices aloud through an `rtc.AudioSource`, and sends `quiz.open` with the seconds to answer. The pages show the card, enable the choices for contestants and count down.
4. **Answers.** A contestant's choice goes to the host only, on `quiz.answer` with the question's id. The host takes it when the sender's identity is a contestant's, the question is the open one, the contestant has not answered it yet, and the host's own clock has not passed the deadline. Clocks on contestants' devices drift and messages from a slow connection arrive late, so the host decides what is late, never the page.
5. **The result.** At the deadline the host sends `quiz.close` with the right choice, and `Scores.score()` gives one point for each right answer. The language model gets only the numbers and the names (`1 of 2 contestants answered right: Alice. Leader: Alice.`) and writes one line; the host says the right answer from `questions.json` and then that line, so it never invents an answer in front of the audience. Without an answer from the model it says a fixed line. The scoreboard goes out on `quiz.scores`.
6. **The producer.** On `quiz.control`, accepted only from the identity `producer`: `pause` holds the show after the current question until `resume`, `skip` closes the open question without points, and `time` adds ten seconds and sends `quiz.open` again with the seconds left.
7. **The end.** The host names the winner (none on a tie), sends `quiz.end`, appends the scores to `QUIZ_RESULTS_FILE` and leaves. What the host says is also sent as captions on the `transcript` topic, for viewers watching without sound.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-quiz-host`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-quiz-host/render.yaml`. It asks for the same values.

Run one instance: the host lives in the server's process. The results file in the container is lost at a redeploy; see below.

## Before you go live

- **Sign-in.** The passcodes stand in for your sign-in. In your application, check who is signed in and decide the role on the server: only the people you invited may be contestants, and only your staff the producer.
- **The questions and the results.** Load the questions of each show from your database, and write the results there instead of `results.jsonl`.
- **Room size.** Everyone in the show is a participant, the host and the producer included. The Free plan allows ten in a room, Pro 25 and Business 100. For a larger audience, see the [live-stage](../live-stage/) example.
- **Fairness.** The host takes the first answer of each contestant and judges lateness by its own clock. Announce the seconds to answer aloud, as the host does, rather than relying on everyone seeing the countdown at the same moment.
- **Disruptive contestants.** Remove a contestant with `participants.remove()` of the server SDK (with `ban=True` to keep them out until their token expires).
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the passcode of the role you picked |
| `The host is already on.` | A show is running in the room; wait for its end |
| No sound from the host, but captions appear | `not spoken: ...` in the log: the speech server refused a request. Check `OPENAI_BASE_URL`, the key and `OPENAI_TTS_MODEL` |
| The host always says "On to the next one!" | `no banter: ...` in the log: the chat model refused a request. Check `OPENAI_CHAT_MODEL` |
| The choices stay greyed out | They open when the host has read the question; only contestants can answer, once per question |
| `Join again` after a reconnect | The server was restarted and forgot the keys: join again |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: the questions file and its checks, the settings, the scoreboard, a question with answers that count and answers that do not (twice, another question, not a contestant), a late answer, the producer's controls from the producer and from someone else, added time, a whole show with a skipped question and a failing language model, a tie, the grants and passcode of each role, the start, renewing a token with and without its key, and the HTTP answers. No request goes to purpleUMe or a model server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
