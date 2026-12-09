# Video job interviews with Express

A candidate opens their interview link, checks the camera and microphone, says whether the interview may be recorded, and talks with one or more interviewers. The interviewers score the candidate beside the video and pass notes to each other in a panel chat the candidate never receives. When the candidate agreed, an interviewer starts the recorder: a Go program you run joins the room as a participant, writes every track to a file, and reports the files to the app when the interview ends. One Express server holds the interviews in memory and serves plain JavaScript pages that join with the browser SDK. This is the [job-interview](../job-interview/) example, written for Express.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The recorder is a participant too, and its minutes count like anyone's. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: sign-in, scheduling, `POST /api/interviews/:id/token` with different grants for the candidate and the interviewers, consent, scorecards, the recorder, Remove, the webhook, the pages and `GET /healthz` |
| [`interviews.mjs`](interviews.mjs) | Interviews, scorecards and recordings, in memory; checking scorecards and averaging them |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/interviewer.js`](public/interviewer.js) | The interviewer page: video, panel chat with `to`, the scorecard saved as you type, Start recording, Remove |
| [`public/candidate.js`](public/candidate.js) | The candidate page: device check, the recording notice and consent, the call, and **Recording** while the recorder is in the room |
| [`public/call.js`](public/call.js), [`public/panel.js`](public/panel.js) | The call both pages share (tiles, the recorder hidden), and who a panel line goes to |
| [`public/home.js`](public/home.js), [`public/summary.js`](public/summary.js) | Sign-in, scheduling and the list; all interviewers' scores and notes, and the recording |
| [`recorder/main.go`](recorder/main.go) | The recorder: `POST /record`, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc) and a subscribe-only token, leaves when the room is empty, reports the files |
| [`recorder/record.go`](recorder/record.go), [`recorder/mkv.go`](recorder/mkv.go) | Writing each track to Matroska (`.mkv`) without encoding again, from the [go-recorder](../go-recorder/) example |
| [`test/`](test) | Tests of the routes, with a made-up secret, a fake REST client and a fake recorder |
| [`Dockerfile`](Dockerfile), [`recorder/Dockerfile`](recorder/Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The two containers, the Render Blueprint for both services, the Railway settings of the app, and the checks of both parts |

## Run it

You need Node.js 20.6 or later, Go 1.26 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create the two `.env` files:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/job-interview-express
   npm install
   cp .env.example .env
   cp recorder/.env.example recorder/.env
   ```

3. In `.env`, put the secret as `PURPLEUME_API_SECRET`, choose an `INTERVIEWER_PASSCODE` of 12 or more characters, and a `RECORDER_SECRET` of 16 or more. In `recorder/.env`, put the same API key secret and the same `RECORDER_SECRET`, and `APP_URL=http://localhost:3000`.
4. Start the recorder in one terminal and the app in another:

   ```sh
   cd recorder && go run .
   ```

   ```sh
   npm run dev
   ```

5. Open http://localhost:3000, sign in with a name and the passcode, and schedule an interview. Copy the candidate link and open it in a private window; tick the consent box and join. Open the interview from the list, and click **Join the interview**. Sign in from a second browser to be a second interviewer. Use headphones or mute the speakers.
6. Write in the panel chat, score the candidate, and click **Start recording**. The candidate sees **Recording**. When everyone has left, the recorder waits 30 seconds, closes its files in `recorder/recordings/interview-<id>/` and reports them; the summary page lists them.

Without `PURPLEUME_WEBHOOK_SECRET` everything works except that interviews are not marked finished; see [Webhooks](#webhooks).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `job-interview-express/render.yaml`. It creates two services from the two Dockerfiles, the app and the recorder, and asks for the secrets. Set `RECORDER_URL` of the app to the recorder's `https://` address, `APP_URL` of the recorder to the app's, and the same `RECORDER_SECRET` on both.

### On Railway

Create a service from this repository with the root directory `job-interview-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Create a second service with the root directory `job-interview-express/recorder`, which has its own Dockerfile. Set the variables of `.env.example` and `recorder/.env.example` on each, with `TRUST_PROXY=1` on the app, keep one replica of each, and give both a public domain.

## How it works

1. **Two kinds of people, two kinds of tokens.** `POST /api/interviews/:id/token` checks who asks. A signed-in interviewer gets `interviewer-<uuid>` from their session cookie, with camera, microphone and `message: true`. The candidate proves their link with its key (an HMAC of the interview id, made by the server and stored nowhere) and gets `candidate-<id>` with camera and microphone and `message: false`. The room name, `interview-<id>`, always comes from the interview record. The key is after `#` in the link, so it never reaches the server with the page request or its logs. Tokens are signed locally with `new AccessToken({ apiSecret }).mint(...)` and last 10 minutes; the SDK calls the route again through `getToken` when it reconnects.
2. **The pages.** The server serves plain HTML and JavaScript from `public/`. `public/call.js` imports `/rtc.js`, which the server serves from `node_modules/@purpleume/rtc/dist/index.js`: the SDK's ES module build has no imports of its own, so no bundler is needed. It calls `Room.connect(token, { getToken })`, publishes the camera and microphone, and attaches each track on `trackSubscribed`.
3. **Panel chat.** Interviewers connect with `messages: true`. Lines go out with `room.sendMessage(text, { topic: 'panel', to })`, where `to` lists the other interviewers in the room. A message without `to` goes to everyone, so when no other interviewer is there the box is disabled instead. The candidate's token cannot send at all. The first line can come before the message channel is ready, so it is tried again for a few seconds.
4. **Scorecards.** Each interviewer's scores (1 to 5 for four criteria) and notes are saved 0.7 seconds after the last change, under their own identity, by a route that only accepts known criteria and whole scores. The candidate has no route that reads them. The summary averages each criterion over the interviewers who scored it.
5. **Consent, then recording.** The candidate's tick is stored with its time. **Start recording** is refused until it is there, then the app calls the recorder's `POST /record` with `RECORDER_SECRET` as a Bearer token.
6. **The recorder.** It mints its own token for the room (`recorder`, publish `false`, subscribe `true`, no messages), joins with `rtc.Connect`, and writes each subscribed track to its own `.mkv` file, Opus for audio and VP8 or H.264 for video as they arrive, nothing encoded again. Both pages hide the recorder's tile and show **Recording** while it is in the room. It leaves 30 seconds after the last person left, and posts the list of files to `/api/recordings` with the same secret.
7. **Webhooks.** The route is mounted with `express.raw()` before `express.json()`, because the signature covers the exact bytes. `verifyWebhook` checks it and each event id is applied once. `participant.joined` for the identity `recorder` turns the state from `starting` to `recording`; `room.finished` marks the interview finished, after which no more tokens are given for it.
8. **Remove.** An interviewer can remove anyone else from the room with `participants.remove` (without a ban, so a candidate who was removed by mistake can join again).

## Webhooks

1. Deploy the app, or start a tunnel to port 3000, for example `cloudflared tunnel --url http://localhost:3000`.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `room.finished`.
3. Put its signing secret (`whsec_...`) in `.env` (or the host's settings) as `PURPLEUME_WEBHOOK_SECRET` and restart.

## Before you go live

- **One process.** The interviews, scorecards and consent live in the memory of one Node process and are lost on restart. Run a single instance, and keep them in your database before you depend on them; the [job-interview](../job-interview/) example has a Redis store.
- **Sign-in.** `INTERVIEWER_PASSCODE` and the name field stand in for your sign-in. Use your auth library's session in `interviewerOf()` in [`app.mjs`](app.mjs), and check that the interviewer is on this interview's panel in the token, scorecard, record and remove routes.
- **Where the files go.** The recorder writes to its own disk; on a container host that disk is lost on every deploy. Upload each file to your storage in `recordRoom` after the files are closed, and report the storage keys instead of the names. Keep recordings only as long as your hiring process needs them, and let candidates ask for them to be deleted.
- **Consent.** Show the candidate what you record and why before the interview, and keep the stored time of their consent with the interview. The candidate sees **Recording** for as long as the recorder is in the room.
- **The candidate link.** It works until the interview is finished. Send it only to the candidate; anyone with it joins as the candidate.
- **One recorder per room.** The recorder refuses a second `POST /record` for a room it is recording. Run one instance, or route requests for a room to the same instance.
- **Room size.** The recorder counts toward your plan's room size (Free 10, Pro 25, Business 100).
- **Limits.** Put a rate limit in front of `/api/session`, for example with `express-rate-limit`, so that the passcode cannot be guessed by trying, and set a spending limit in the dashboard.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-Proto` itself, as Render's and Railway's do; then the session cookie is marked `Secure`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET ...` or `Set INTERVIEWER_PASSCODE ...` | Put the values in `.env` (or the service's variables) and restart |
| `wrong passcode` | Type the value of `INTERVIEWER_PASSCODE` |
| **Open the link exactly as you received it** or `sign in, or open the link you were sent` | The candidate link was cut off: the part after `#k=` is needed |
| `this interview has ended` | The room finished (webhook); schedule a new interview |
| `no such interview` after a restart | The interviews were in memory. Schedule the interview again |
| **Set RECORDER_URL and RECORDER_SECRET to record** | Add both to the app's settings and restart |
| **Start recording** stays off | The candidate did not tick the consent box before joining |
| `the recorder did not start: ...` | Check that the recorder runs (`GET /healthz`), that `RECORDER_URL` points to it and that both sides have the same `RECORDER_SECRET` |
| The state stays `starting` | The webhook does not arrive; the recording still runs. Check the endpoint's deliveries in the dashboard |
| The files never show up | Check `APP_URL` of the recorder and its log: `report attempt ... the app answered 401` means the secrets differ |
| `Not saved: ...` under the scorecard | The session expired; sign in again |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the signing secret of that endpoint, and that nothing in front of the server re-encodes the body |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
cd recorder && go test ./...
```

`npm test` runs the tests of sign-in, the pages that need it, scheduling, both kinds of tokens and their grants, consent, scorecards and the summary, panel recipients, starting the recorder and its report, Remove (with a fake REST client) and the webhook (signature on the raw body, the recorder joining, the room finishing, repeats). `go test` checks the recorder's HTTP service (the secret, the room name, one recording per room, the report) and the Matroska writer. No request goes to purpleUMe. To check recordings without a player: `RECORDINGS=recordings/interview-<id> go test -run TestRecordings -v` in `recorder/`.

More: [documentation](https://purpleume.com/docs/), [join from a server](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
