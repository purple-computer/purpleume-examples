# AI mock interviewer

A candidate types the role, picks the kind of interview and its length, pastes the job description, turns on the camera and goes through a practice interview. A Python program joins the room as the interviewer: it writes a plan of questions from the job description, asks each question aloud and shows it on the page, waits for the answer with the longer pauses of someone who is thinking (or until the candidate presses **I'm done**), asks one follow-up when the answer missed a point, and keeps to time. At the end it sends a written review and closes the room. The recipe is `Interviewer.interview()` in [`interviewer.py`](interviewer.py).

**Status:** This example has not been tried with a real speech or language model API: the tests and a live call in a purpleUMe room used a made-up server that answers like the OpenAI-style API. It has not yet been tested on Railway or Render. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、本物の音声認識・言語モデル・音声合成の API では確かめていません。テストと purpleUMe のルームでの実際の通話は、OpenAI 形式の API と同じ形で答える偽物のサーバーで確かめました。Railway・Render での動作もまだ確かめていません。問題があれば Issue でお知らせください。

</details>

**Each interview is two participants in a 720p room: $0.144 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 690 interview-hours a month during the beta. The speech and language model server is billed by whoever runs it. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`interviewer.py`](interviewer.py) | The interviewer: joins the room with `purpleume.rtc`, writes the plan, asks the questions with a card on `interview.question`, collects each answer, asks the model for a follow-up, sends the review on `interview.review` and closes the room with the REST API |
| [`llm.py`](llm.py) | Speech to text, chat completions and text to speech over the OpenAI-style HTTP API; `parse_json()` for the plan and the follow-up |
| [`voice.py`](voice.py) | Cuts the candidate's sound into utterances by loudness, with two seconds of quiet as the end, and `finish()` for **I'm done**; sends a message again while messages are not open yet |
| [`server.py`](server.py) | Serves the page, checks the passcode and the settings, picks a room for each interview, signs the tokens and starts an interviewer there; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins with `@purpleume/rtc`, publishes the camera and the microphone, plays the interviewer, shows the question card, the progress, the time left, the captions and the review, sends **I'm done** to the interviewer only |
| [`test_interviewer.py`](test_interviewer.py) | Tests with a made-up speech and language model server |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, and a server with the OpenAI-style `/audio/transcriptions`, `/chat/completions` and `/audio/speech`: a hosted one, or one on your own machine.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/ai-mock-interview
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, and the speech and language model server. Then start the server:

   ```sh
   python server.py
   ```

4. Open http://localhost:3000, type the passcode and the role, and click **Start the interview**. Allow the camera and the microphone. The interviewer greets you and asks the first question; answer it, and press **I'm done** when you have finished. Use headphones, so that the interviewer does not hear itself.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine, and closes the room at the end |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `OPENAI_BASE_URL` | required | The address of the API, up to and including the version, for example `http://127.0.0.1:8000/v1` |
| `OPENAI_API_KEY` | empty | The key of that server. Leave it empty for a server that needs none |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | required | The models for speech to text, the plan, the follow-ups and the review, text to speech, and the voice |
| `MAX_CONVERSATIONS` | `4` | Interviews at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `interview-` | The start of the interviews' room names |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `PORT` | `3000` | The port of the page |

To send an interviewer into a room of your own application instead, run `python interviewer.py <room> <candidate identity> "<role>" [minutes]` with the same `.env`.

## How it works

1. **The setup.** The page posts the passcode, the role, the kind (`behavioural` or `technical`), the length (10, 15 or 20 minutes) and the job description to `POST /api/token`. The server checks them, picks a new room name (`interview-...`) and an identity for the candidate (`candidate-...`), signs the token and starts an interviewer for that room. The candidate may publish the camera and the microphone, subscribe and send messages (for **I'm done**); the interviewer may publish a microphone, subscribe and send messages. Both tokens are for a 720p room.
2. **The plan.** While the page joins, the interviewer asks the model for a plan: a JSON list of questions, each with the points a strong answer covers. `check_plan()` keeps what is well formed and falls back to three questions of the chosen kind when nothing is.
3. **Joining.** The interviewer joins with `rtc.connect(token, subscribe="audio", messages=True, on_message=...)`: it hears the candidate and never receives the video, which stays for the candidate's practice. It waits up to two minutes for the candidate's microphone, then greets them.
4. **A question.** For each question the interviewer sends a card on `interview.question` to the candidate only, with the number, the total and the seconds left, and speaks the question. The page shows the card and counts down on its own clock from the seconds it was given.
5. **The answer.** Two seconds of quiet end an utterance; each utterance is transcribed and captioned. The answer is over when the candidate presses **I'm done** (`interview.done`, accepted only from the candidate's identity: it ends the current utterance at once), when three seconds pass after an utterance without a new one, or after three minutes. With no word in 45 seconds the interviewer moves on.
6. **A follow-up.** The answer goes to the model with the question and its points; the model returns `{"follow_up": "..."}` or an empty string. The interviewer asks at most one follow-up per question, and none in the last quarter of the time. When less than 30 seconds are left, it stops asking.
7. **The end.** The interviewer thanks the candidate, asks the model for a review of the whole conversation, sends it on `interview.review` (cut to fit a message) and closes the room with `AsyncClient.rooms.close()`. The page shows the review and the `room_closed` reason.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `ai-mock-interview`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables, and give it a public domain.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `ai-mock-interview/render.yaml`. It asks for the same values.

Run one instance: the interviewers live in the server's process.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity from the session and limit how many interviews one person may start.
- **Keep the review.** The review goes to the page only, and `Interviewer.record` holds the conversation until the interviewer leaves. Save both to your database at the end of `interview()` if candidates should find them later.
- **Video.** The interviewer uses only the audio, and the review is based on what was said. If you add any judgement of the video, tell candidates exactly what is looked at, and record only with their consent.
- **Pauses.** People stop to think in interviews. Two seconds end an utterance and three more end the answer; try them with real candidates before you change them, and keep **I'm done**.
- **Test your models.** Try the plan, follow-up and review prompts with the model you deploy. Some models wrap JSON in a code block (which `parse_json()` accepts) or ask several follow-ups in one; the interviewer asks only the one it gets.
- **Tell people that an agent listens.** The interviewer is listed like any participant, with the name `Interviewer`. The job description and what candidates say go to the speech and language model server you configured.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the camera and the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `default plan: ...` in the log | The model did not return a plan as JSON; the interviewer uses three questions of the chosen kind. Try another model |
| The interviewer never moves on | Somebody is still talking, or noise counts as speech: press **I'm done**, use headphones, or raise `AGENT_VAD_LEVEL` |
| `not spoken: ...` or `not transcribed: ...` | The speech server refused a request: check `OPENAI_BASE_URL`, the key and the model names |
| No review, and the room stays open | The interviewer stopped with an error; the log says which (`the interview stopped: ...`) |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret: pauses that do not end an answer and **I'm done** ending one at once, the checks of the plan and its default, a whole interview through a made-up server (the question cards to the candidate only, one follow-up, the review and closing the room), moving on without an answer, **I'm done** from the candidate and from someone else, the grants of both tokens, the checks of the settings, the passcode, a new token for the same interview, and the HTTP answers. No request goes to purpleUMe or a model server.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/), [python-voice-agent](../python-voice-agent/).
