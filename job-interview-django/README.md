# Video job interviews with scorecards and recording, in Django

The [job-interview](../job-interview/) example written as a Django project. A candidate opens their interview link, checks the camera and microphone, says whether the interview may be recorded, and talks with one or more interviewers. The interviewers score the candidate beside the video and pass notes to each other in a panel chat the candidate never receives. When the candidate agreed, an interviewer starts the recorder: a Go program you run joins the room as a participant, writes every track to a file, and reports the files to the app when the interview ends. purpleUMe does not record rooms; the recording is yours.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The recorder is a participant too, and its minutes count like anyone's. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`interviews/purpleume.py`](interviews/purpleume.py) | The token for the candidate or an interviewer, with different grants for each, and the REST client |
| [`interviews/views.py`](interviews/views.py) | The sign-in and scheduling forms, the pages, and the JSON views: token, consent, scorecard, record, remove, the recorder's report and purpleUMe's webhook |
| [`interviews/models.py`](interviews/models.py) | `Interview` (consent, recording, end), `Scorecard` (one per interviewer) and `WebhookEvent` (event ids already applied) |
| [`interviews/templates/interviews/`](interviews/templates/interviews/) | The pages: sign-in, the list, the interviewer's room, the candidate's room and the summary |
| [`interviews/static/interviews/interviewer.js`](interviews/static/interviews/interviewer.js) | The interviewer page: video, panel chat with `to`, the scorecard saved as you type, Start recording, Remove |
| [`interviews/static/interviews/candidate.js`](interviews/static/interviews/candidate.js) | The candidate page: device check, the recording notice and consent, the call, and **Recording** while the recorder is in the room |
| [`interviews/tests/test_interviews.py`](interviews/tests/test_interviews.py) | Tests of the sign-in, both kinds of tokens, consent, scorecards, recording, remove and the webhook |
| [`recorder/main.go`](recorder/main.go) | The recorder: `POST /record`, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc) and a subscribe-only token, leaves when the room is empty, reports the files |
| [`recorder/record.go`](recorder/record.go), [`recorder/mkv.go`](recorder/mkv.go) | Writing each track to Matroska (`.mkv`) without encoding again, from the [go-recorder](../go-recorder/) example |
| [`Dockerfile`](Dockerfile), [`recorder/Dockerfile`](recorder/Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | Both containers, the Render Blueprint for both services, the Railway settings of the app, and the checks of both parts |

## Run it

You need Python 3.12 or later, Go 1.26 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create the two `.env` files and the database:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/job-interview-django
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   cp .env.example .env
   cp recorder/.env.example recorder/.env
   python manage.py migrate
   ```

3. In `.env`, put the secret as `PURPLEUME_API_SECRET`, choose an `INTERVIEWER_PASSCODE` of 12 or more characters, and a `RECORDER_SECRET` of 16 or more. In `recorder/.env`, put the same API key secret and the same `RECORDER_SECRET`, and `APP_URL=http://localhost:8000`.
4. Start the recorder in one terminal and the app in another:

   ```sh
   cd recorder && go run .
   ```

   ```sh
   python manage.py runserver
   ```

5. Open http://localhost:8000, sign in with a name and the passcode, and schedule an interview. Copy the candidate link and open it in a private window; tick the consent box and join. Open the interview from the list, and click **Join the interview**. Sign in from a second browser to be a second interviewer. Use headphones or mute the speakers.
6. Write in the panel chat, score the candidate, and click **Start recording**. The candidate sees **Recording**. When everyone has left, the recorder waits 30 seconds, closes its files in `recorder/recordings/interview-<id>/` and reports them; the summary page lists them.

Without `PURPLEUME_WEBHOOK_SECRET` everything works except that interviews are not marked finished; see [Webhooks](#webhooks).

## How it works

1. **Two kinds of people, two kinds of tokens.** The token view checks who asks. A signed-in interviewer has `interviewer-<uuid>` in `request.session`, and gets camera, microphone and `message=True`. The candidate proves their link with its key (a signature of the interview id made with Django's `Signer`, stored nowhere) and gets `candidate-<id>` with camera and microphone and `message=False`. The room name, `interview-<id>`, always comes from the `Interview` row. The key is after `#` in the link, so it never reaches the server with the page request or its logs.
2. **Panel chat.** Lines go out with `room.sendMessage(text, { topic: 'panel', to })`, where `to` lists the other interviewers in the room. A message without `to` goes to everyone, so when no other interviewer is there the box is disabled instead. The candidate's token cannot send at all, and the page drops panel lines that do not come from an interviewer.
3. **Scorecards.** Each interviewer's scores (1 to 5 for four criteria) and notes are saved 0.7 seconds after the last change, with `update_or_create` under their own identity, by a `PUT` view that only accepts known criteria and whole scores. The candidate has no view that reads them. The summary averages each criterion over the interviewers who scored it.
4. **Consent, then recording.** The candidate's tick is stored with its time. **Start recording** is refused until it is there, then the view calls the recorder's `POST /record` with `RECORDER_SECRET` as a Bearer token.
5. **The recorder.** It mints its own token for the room (`recorder`, publish `false`, subscribe `true`, no messages), joins with `rtc.Connect`, and writes each subscribed track to its own `.mkv` file, Opus for audio and VP8 or H.264 for video as they arrive, nothing encoded again. Both pages hide the recorder's tile and show **Recording** while it is in the room. It leaves 30 seconds after the last person left, and posts the list of files to `/api/recordings` with the same secret; that view is `csrf_exempt` and compares the secret in constant time.
6. **Webhooks.** `participant.joined` for the identity `recorder` turns the state from `starting` to `recording`; `room.finished` marks the interview finished, after which no more tokens are given for it. `verify_webhook_request(request.body, request.headers, secret)` checks the signature on the raw body, and each event id is saved in `WebhookEvent` so a repeat is applied once.
7. **Remove.** An interviewer can remove anyone else from the room with `participants.remove` (without a ban, so a candidate who was removed by mistake can join again).
8. **CSRF stays on.** The forms carry `{% csrf_token %}`, and the scripts send the `csrftoken` cookie in the `X-CSRFToken` header. Only the recorder's report and the webhook are exempt, and both check a secret instead.

## Webhooks

1. Deploy the app, or start a tunnel to port 8000, for example `cloudflared tunnel --url http://localhost:8000` (add the tunnel's host name to `DJANGO_ALLOWED_HOSTS`).
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `room.finished`.
3. Put its signing secret (`whsec_...`) in `.env` (or the host's settings) as `PURPLEUME_WEBHOOK_SECRET`.

## Deploy it

1. Deploy [`recorder/`](recorder/) where a program can run for hours: a VM with `go build` and a service manager, or the [`Dockerfile`](recorder/Dockerfile) on a container host. Set `PURPLEUME_API_SECRET`, `RECORDER_SECRET` and `APP_URL` (the app's `https://` address). It answers `GET /healthz`.
2. Deploy the app. On Render, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `job-interview-django/render.yaml`: it creates both services and asks for the values. On Railway, create a service with the root directory `job-interview-django` ([`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`) and a second one with `job-interview-django/recorder`. Set `RECORDER_URL` to the recorder's `https://` address and the same `RECORDER_SECRET`.
3. Add the webhook as described in [Webhooks](#webhooks).

## Before you go live

- **Sign-in.** `INTERVIEWER_PASSCODE` and the name field stand in for your sign-in. Use Django's own users (`login_required`, and a model of who sits on which panel), and check panel membership in the token, scorecard, record and remove views.
- **The database.** SQLite in `data/` is for trying the example. On Render and Railway that file is lost on every deploy, scorecards included. Use PostgreSQL before real interviews.
- **Where the files go.** The recorder writes to its own disk; on a container host that disk is lost on every deploy. Upload each file to your storage in `recordRoom` after the files are closed, and report the storage keys instead of the names. Keep recordings only as long as your hiring process needs them, and let candidates ask for them to be deleted.
- **Consent.** Show the candidate what you record and why before the interview, and keep the stored time of their consent with the interview. The candidate sees **Recording** for as long as the recorder is in the room.
- **The candidate link.** It works until the interview is finished. Send it only to the candidate; anyone with it joins as the candidate. Changing `DJANGO_SECRET_KEY` changes every link.
- **One recorder per room.** The recorder refuses a second `POST /record` for a room it is recording. Run one instance, or route requests for a room to the same instance.
- **Room size.** The recorder counts toward your plan's room size (Free 10, Pro 25, Business 100).
- **One process.** The rate limits count in the memory of the one Gunicorn process that [`start.sh`](start.sh) starts. With more processes, use Redis or the database as Django's cache.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set INTERVIEWER_PASSCODE ...` | Put the values in `.env` and restart, or add them to the service's variables |
| `Wrong passcode.` | Type the value of `INTERVIEWER_PASSCODE` |
| `sign in, or open the link you were sent` | The candidate link was cut off: the part after `#k=` is needed |
| `this interview has ended` | The room finished (webhook); schedule a new interview |
| **Set RECORDER_URL and RECORDER_SECRET to record** | Add both to the app's settings and restart |
| **Start recording** stays off | The candidate did not tick the consent box before joining |
| `the recorder did not start: ...` | Check that the recorder runs (`GET /healthz`), that `RECORDER_URL` points to it and that both sides have the same `RECORDER_SECRET` |
| The state stays `starting` | The webhook does not arrive; the recording still runs. Check the endpoint's deliveries in the dashboard |
| The files never show up | Check `APP_URL` of the recorder and its log: `report attempt ... the app answered 401` means the secrets differ |
| `Not saved: ...` under the scorecard | The session expired; sign in again |
| `HTTP 403` on any button | The CSRF check failed: reload the page. On a custom domain, add it to `DJANGO_ALLOWED_HOSTS` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
pip install -r requirements-dev.txt
pytest
cd recorder && go test ./...
```

`pytest` runs the tests of sign-in and its limit, scheduling, both kinds of tokens and their grants, the CSRF check, consent, scorecards and the summary, starting the recorder and its report, remove (with a fake REST client) and the webhook (signature, the recorder joining, the room finishing, repeats). `go test` checks the recorder's HTTP service (the secret, the room name, one recording per room, the report) and the Matroska writer. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs both, and builds both containers when Docker is there.

More: [documentation](https://purpleume.com/docs/), [join from a server](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/).
