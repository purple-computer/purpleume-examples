# Meeting summary to Slack when the room finishes

People meet in a voice room from a web page. A Python program, the note-taker, joins every meeting as a quiet participant: it turns what each person says into text, shows it in the room as captions and keeps the transcript with the speakers' names. When the last person has left, the note-taker leaves too, which ends the room, asks a model for a summary with decisions and action items, and posts it to a Slack channel through an incoming webhook. The recipe is `Notetaker.finish()` in [`notetaker.py`](notetaker.py).

**Status:** This example has not yet been tested on Railway or Render, and it has not been tried against the real OpenAI API, another real speech-to-text or chat model, or a real Slack workspace: its tests and our meeting through purpleUMe used a made-up OpenAI-compatible server and a made-up Slack webhook, so the quality of real summaries and how Slack shows them are not something we have looked at. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Railway・Render での動作と、本物の OpenAI API や実際の文字起こし・チャットのモデル、実際の Slack のワークスペースでの動作をまだ確かめていません。テストと purpleUMe での会議の確認には、OpenAI 互換の偽のサーバーと偽の Slack の Webhook を使ったので、実際の要約の質や Slack での見え方は見ていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**A meeting of two people is three participants (with the note-taker) in an audio-only room: $0.045 an hour.** On the Free plan, the $50 free allowance of each billing period and the $50 beta credit cover about 2,200 such meeting-hours a month during the beta. The speech-to-text and model requests are billed by whoever runs them. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`notetaker.py`](notetaker.py) | The note-taker in the room: joins with `purpleume.rtc`, publishes nothing, cuts each microphone into utterances, transcribes them with `/audio/transcriptions`, sends captions with `rtc.send_transcript`, and at the end summarizes with `/chat/completions` and posts to Slack |
| [`server.py`](server.py) | Serves the page, checks the passcode, starts a meeting and its note-taker, signs the tokens for the people who join; `GET /healthz` |
| [`public/app.js`](public/app.js) | Joins the room with `@purpleume/rtc`, publishes the microphone, plays the others, lists the people and shows the captions |
| [`test_notetaker.py`](test_notetaker.py) | Tests with a made-up OpenAI-compatible server, a made-up Slack webhook and a made-up room |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json), [`render.yaml`](render.yaml) | The container and the settings for Railway and Render |

## Run it

You need Python 3.11 or later, a purpleUMe account, a server with the OpenAI-style `/audio/transcriptions` and `/chat/completions` (OpenAI itself, or a server of your own), and a Slack channel where you may add an app.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. In Slack, [create an app with an incoming webhook](https://api.slack.com/messaging/webhooks) for the channel that gets the summaries, and copy the webhook URL (`https://hooks.slack.com/services/...`).
3. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/summarize-to-slack
   python -m venv .venv
   . .venv/bin/activate            # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   ```

4. In `.env`, set `PURPLEUME_API_SECRET`, a `ROOM_PASSCODE` of at least 12 characters, `SLACK_WEBHOOK_URL`, the model key and the two model names. Then start the server:

   ```sh
   python server.py
   ```

5. Open http://localhost:3000, type your name and the passcode and click **Start a meeting**. Open the link the page shows in another browser or on another device, type another name and the passcode, and talk. Captions appear on both pages. Click **Leave** on both: about 15 seconds later the summary is in Slack. Use headphones, so that each microphone hears one person.

| Variable | Default | |
| --- | --- | --- |
| `PURPLEUME_API_SECRET` | required | API key secret; signs the tokens on this machine |
| `ROOM_PASSCODE` | required | At least 12 characters; stands in for your sign-in |
| `SLACK_WEBHOOK_URL` | required | The incoming webhook of the channel; keep it secret |
| `OPENAI_BASE_URL`, `OPENAI_API_KEY` | required (key: empty) | The model server and its key |
| `OPENAI_STT_MODEL`, `OPENAI_CHAT_MODEL` | required | The speech-to-text model and the model that writes the summary |
| `AGENT_LANGUAGE` | empty | The language that is spoken (`en`, `ja`, ...) |
| `SUMMARY_PROMPT` | built in | Instructions for the summary |
| `NOTETAKER_CAPTIONS` | `on` | `off` keeps the captions out of the room; the summary is still written |
| `AGENT_VAD_LEVEL` | `500` | How loud 20 ms of sound must be to count as speech |
| `MAX_MEETINGS` | `4` | Meetings at the same time; more are refused until one ends |
| `ROOM_PREFIX` | `meeting-` | The beginning of the room names this server picks |
| `PORT` | `3000` | The port of the page |

To send the note-taker into a room of your own application instead, run `python notetaker.py <room>` with the same `.env`. It waits two minutes for the first person.

## How it works

1. **A meeting.** The page posts the name and the passcode to `POST /api/token`. Without a room, the server picks one (`meeting-...`), starts a note-taker there and returns a token. The page shows a link with the room after `#`; whoever opens it posts the passcode with that room and joins the same meeting. A room whose note-taker has left is refused, so a meeting cannot start again without one.
2. **Tokens.** All tokens carry `max_resolution="audio"`, the same in the whole room, whose participant minutes have a lower price. People may publish the microphone and subscribe, but not send messages, so every caption comes from the note-taker. The note-taker may subscribe and send messages, and publish nothing.
3. **Listening.** The note-taker joins with `rtc.connect(token, subscribe="audio", messages=True)` and reads each microphone as 16-bit PCM at 16 kHz. A loudness check cuts it into utterances; each one goes to `/audio/transcriptions` and becomes a line with the time, the speaker's display name and the text. `rtc.send_transcript` shows it to everybody in the room.
4. **The end.** Once somebody has been in the room, the note-taker counts the seconds in which it is alone. After 15, it leaves; with nobody left, purpleUMe ends the room.
5. **The summary.** `finish()` waits for the transcriptions that are still running, sends the transcript (the last 60,000 characters of a longer one) to `/chat/completions` with instructions for a summary, decisions and action items, and posts `{"text": ...}` to the webhook, with a head line: the room, the start time, the length and the names of the people who spoke. `&`, `<` and `>` are escaped, so that nothing a person says or types as a name becomes a Slack link or a `@channel` mention. When Slack answers `429` or `5xx`, it tries twice more. When the model fails, the post says so instead of the summary. A meeting in which nobody spoke posts nothing.

## Deploy it

- **Railway.** Create a service from this repository with the root directory `summarize-to-slack`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `/healthz`. Set the variables of `.env.example` in the service's variables.
- **Render.** New > Blueprint, pick this repository, and set the Blueprint path to `summarize-to-slack/render.yaml`. It asks for the same values.

Run one instance: the note-takers and their transcripts live in the server's process. A restart during a meeting loses that meeting's transcript and summary.

## Before you go live

- **Sign-in.** `ROOM_PASSCODE` stands in for your sign-in. In your application, check who is signed in, take the identity and the display name from the session and decide who may start a meeting.
- **Tell people.** The note-taker is listed in the room like any participant, with the name `Note-taker`, and the captions show that it listens. What people say goes to the speech and model servers you configured, and the summary goes to the Slack channel: decide who may read that channel. Recording and analysing a meeting can need the consent of everyone in it; check the rules where you and the participants are.
- **Keep the transcript.** This example keeps the lines in memory and forgets them after the post. To survive a restart, or to attach the full transcript to the summary, write each line to your database as it comes, and delete it after the retention period you choose.
- **The end of a meeting.** The note-taker decides that a meeting is over when it has been alone for 15 seconds (`LEAVE_AFTER` in `notetaker.py`). Change it to fit your meetings. If the transcript lives in your database, the summary can also start from the `room.finished` webhook in your backend (see [webhooks](https://purpleume.com/docs/webhooks/)); verify its signature on the raw body and handle each event id once.
- **One channel per team.** The webhook URL decides the channel. For several teams, store a webhook URL per meeting when it is created and pass it to the note-taker.
- **Licences.** `purpleume[rtc]` installs aiortc, which installs PyAV (`av`). The PyAV packages on PyPI contain FFmpeg libraries, and some builds include GPL-licensed components. If you distribute a product that includes them, such as a container image, check the licence terms of what you distribute.

Browsers allow the microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set ...` in the log or on the page | Add the variable to `.env` or the service's variables and restart |
| `Wrong passcode` | Type the `ROOM_PASSCODE` of the server |
| `This meeting has ended` | The note-taker of that room has left; start a new meeting |
| No captions, and the log shows no `heard ...` lines | Speak louder, or lower `AGENT_VAD_LEVEL` |
| `nothing was said in ...; no summary` | Nobody's words were transcribed; check the lines above it for `no transcript` errors |
| `the summary of ... did not reach Slack: Slack answered 404` (or `403`) | The webhook was removed or the app lost access to the channel; create a new webhook |
| `connection_failed` or a long wait | The machine needs outgoing HTTPS and WebSocket connections to `*.purpleume.com`, and UDP for the media |

## Test

```sh
python -m unittest
```

runs the tests with a made-up secret, a made-up OpenAI-compatible server and Slack webhook on `127.0.0.1`, and a made-up room: the settings, the cutting into utterances, the Slack message (head line and escaping), a long transcript keeping its end, a meeting of two people from their first words to the post in Slack (captions, one summary request with the whole transcript, one post with the names), captions turned off, a meeting with nothing said, the model failing, Slack answering `429` and `503` before `200`, Slack refusing with `404`, the grants of the tokens, the passcode and the name, and the HTTP API from a new meeting to a second person and a reconnect. No request goes to purpleUMe, OpenAI or Slack.

More: [join from Go and Python](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/).
