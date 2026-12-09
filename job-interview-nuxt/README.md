# Video job interviews with scorecards and recording, in Nuxt

A candidate opens their interview link, checks the camera and microphone, says whether the interview may be recorded, and talks with one or more interviewers. The interviewers score the candidate beside the video and pass notes to each other in a panel chat the candidate never receives. When the candidate agreed, an interviewer starts the recorder: a Go program you run joins the room as a participant, writes every track to a file, and reports the files to the app when the interview ends. purpleUMe does not record rooms; the recording is yours.

The same app as [job-interview](../job-interview/) (Next.js), written the way a Nuxt app usually is: pages with `useFetch`, the call in `.client.vue` components around [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), and Nitro server routes for the tokens, the scorecards and the recorder.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The recorder is a participant too, and its minutes count like anyone's. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=job-interview-nuxt&project-name=job-interview-nuxt&repository-name=job-interview-nuxt&env=PURPLEUME_API_SECRET,INTERVIEWER_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20interviewers&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fjob-interview-nuxt%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the interviews, and asks for two values. The recorder does not run on Vercel: it is a long-running program, so deploy [`recorder/`](recorder/) to a server or container host and add `RECORDER_URL` and `RECORDER_SECRET` afterwards (see [Deploy it](#deploy-it)). [`render.yaml`](render.yaml) deploys both to Render.

| File | What it does |
| --- | --- |
| [`server/lib/tokens.ts`](server/lib/tokens.ts), [`server/api/interviews/[id]/token.post.ts`](server/api/interviews/[id]/token.post.ts) | The token: for the candidate with the key of their link, for interviewers by their session; different grants for each |
| [`app/composables/useInterviewRoom.ts`](app/composables/useInterviewRoom.ts) | The room as refs: `Room.connect`, the people without the recorder, **Recording**, panel chat with `sendMessage(text, { topic, to })` |
| [`app/components/InterviewerRoom.client.vue`](app/components/InterviewerRoom.client.vue) | The interviewer's call: video, Remove, and panel chat to the other interviewers |
| [`app/components/ScorecardPanel.vue`](app/components/ScorecardPanel.vue), [`app/components/RecordingPanel.vue`](app/components/RecordingPanel.vue) | The scorecard saved as you type; the consent and recording state, and Start recording |
| [`app/components/CandidateRoom.client.vue`](app/components/CandidateRoom.client.vue) | The candidate page: device check, the recording notice and consent, the call, and **Recording** while the recorder is in the room |
| [`app/pages/interview/[id]/summary.vue`](app/pages/interview/[id]/summary.vue) | All interviewers' scores and notes, and the recording, for panel members |
| [`server/lib/actions.ts`](server/lib/actions.ts) | What the scheduling, consent, scorecard, record, report and remove routes decide, with no h3 in it |
| [`server/lib/recorder.ts`](server/lib/recorder.ts), [`server/api/recordings.post.ts`](server/api/recordings.post.ts) | Starting the recorder once consent is stored; its report of the files it wrote |
| [`server/api/webhooks/purpleume.post.ts`](server/api/webhooks/purpleume.post.ts), [`server/lib/webhook.ts`](server/lib/webhook.ts) | purpleUMe's webhook on the raw body: the recorder joined, the room finished |
| [`server/utils/interview.ts`](server/utils/interview.ts) | The private runtime config, the token signer, the REST client, the store and the session cookie, for every route |
| [`server/lib/interviews.ts`](server/lib/interviews.ts), [`server/lib/kv.ts`](server/lib/kv.ts) | Interviews, scorecards and recordings, in Upstash Redis or in memory |
| [`server/lib/session.ts`](server/lib/session.ts) | A stand-in sign-in for interviewers (name and passcode, signed cookie) |
| [`shared/utils/panel.ts`](shared/utils/panel.ts) | The panel recipients, the recorder's identity and the criteria, for the pages and the routes |
| [`recorder/main.go`](recorder/main.go) | The recorder: `POST /record`, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc) and a subscribe-only token, leaves when the room is empty, reports the files |
| [`recorder/record.go`](recorder/record.go), [`recorder/mkv.go`](recorder/mkv.go) | Writing each track to Matroska (`.mkv`) without encoding again, from the [go-recorder](../go-recorder/) example |
| [`Dockerfile`](Dockerfile), [`recorder/Dockerfile`](recorder/Dockerfile), [`render.yaml`](render.yaml), [`ci.sh`](ci.sh) | Both containers, the Render Blueprint for both services, and the checks of both parts |

## Run it

You need Node.js 22.22.3 or later, Go 1.26 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create the two `.env` files:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/job-interview-nuxt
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

Without `PURPLEUME_WEBHOOK_SECRET` everything works except that interviews are not marked finished, and the state shows `starting` until the recorder's report arrives; see [Webhooks](#webhooks).

## How it works

1. **Two kinds of people, two kinds of tokens.** The token route checks who asks. A signed-in interviewer gets `interviewer-<uuid>` from their session, with camera, microphone and `message: true`. The candidate proves their link with its key (an HMAC of the interview id, made by the server and stored nowhere) and gets `candidate-<id>` with camera and microphone and `message: false`. The room name, `interview-<id>`, always comes from the interview record. The key is after `#` in the link, so it never reaches the server with the page request or its logs; `CandidateRoom.client.vue` reads it in the browser and sends it with the token request.
2. **The call in the browser only.** The components that use `@purpleume/rtc` end in `.client.vue`, so Nuxt does not load the SDK during server rendering. `useInterviewRoom` keeps the `Room` in a `shallowRef` and counts its events in a `version` ref, so the computed people and buttons follow the room without Vue wrapping the SDK's objects. Pages read the session and the interview with `useFetch`, which passes the request's cookie on to the route during server rendering.
3. **Panel chat.** The interviewers connect with `messages: true`; the candidate connects without them. Lines go out with `room.sendMessage(text, { topic: 'panel', to })`, where `to` lists the other interviewers in the room. A message without `to` goes to everyone, so when no other interviewer is there the box is disabled instead. Right after the messages open, a first send can still come back as `not_connected`; it is sent once more half a second later. The candidate's token cannot send at all.
4. **Scorecards.** Each interviewer's scores (1 to 5 for four criteria) and notes are saved 0.7 seconds after the last change, under their own identity, by a route that only accepts known criteria and whole scores. The candidate has no route that reads them. The summary averages each criterion over the interviewers who scored it.
5. **Consent, then recording.** The candidate's tick is stored with its time. **Start recording** is refused until it is there, then the route calls the recorder's `POST /record` with `RECORDER_SECRET` as a Bearer token.
6. **The recorder.** It mints its own token for the room (`recorder`, publish `false`, subscribe `true`, no messages), joins with `rtc.Connect`, and writes each subscribed track to its own `.mkv` file, Opus for audio and VP8 or H.264 for video as they arrive, nothing encoded again. Both pages hide the recorder's tile and show **Recording** while it is in the room. It leaves 30 seconds after the last person left, and posts the list of files to `/api/recordings` with the same secret.
7. **Webhooks.** `participant.joined` for the identity `recorder` turns the state from `starting` to `recording`; `room.finished` marks the interview finished, after which no more tokens are given for it. The route reads the body with `readRawBody`, because the signature covers the exact bytes, and each event id is applied once.
8. **Remove.** An interviewer can remove anyone else from the room with `participants.remove` (without a ban, so a candidate who was removed by mistake can join again with the same link).
9. **Settings.** The secrets are private `runtimeConfig` keys in [`nuxt.config.ts`](nuxt.config.ts), read on the server only; [`server/utils/interview.ts`](server/utils/interview.ts) also reads them under the names in `.env.example`. Nothing is under `public`.

## Webhooks

1. Deploy the app, or start a tunnel to port 3000, for example `cloudflared tunnel --url http://localhost:3000`.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `room.finished`.
3. Put its signing secret (`whsec_...`) in `.env` (or the host's settings) as `PURPLEUME_WEBHOOK_SECRET`.

## Deploy it

1. Deploy [`recorder/`](recorder/) where a program can run for hours: a VM with `go build` and a service manager, or the [`Dockerfile`](recorder/Dockerfile) on a container host. Set `PURPLEUME_API_SECRET`, `RECORDER_SECRET` and `APP_URL` (the app's `https://` address). It answers `GET /healthz`.
2. Deploy the app with the Vercel button above (Nitro picks its Vercel preset there by itself), or on Render with [`render.yaml`](render.yaml), which creates both services from their Dockerfiles. Set `RECORDER_URL` to the recorder's `https://` address and the same `RECORDER_SECRET`. On Render without Upstash, keep the app at one instance: the interviews are in its memory.
3. Add the webhook as described in [Webhooks](#webhooks).

## Before you go live

- **Sign-in.** `INTERVIEWER_PASSCODE` and the name field stand in for your sign-in. Use your auth library's session in [`server/lib/session.ts`](server/lib/session.ts), and check that the interviewer is on this interview's panel in the token, scorecard, record and remove routes.
- **Where the files go.** The recorder writes to its own disk; on a container host that disk is lost on every deploy. Upload each file to your storage in `recordRoom` after the files are closed, and report the storage keys instead of the names. Keep recordings only as long as your hiring process needs them, and let candidates ask for them to be deleted.
- **Consent.** Show the candidate what you record and why before the interview, and keep the stored time of their consent with the interview. The candidate sees **Recording** for as long as the recorder is in the room.
- **The candidate link.** It works until the interview is finished. Send it only to the candidate; anyone with it joins as the candidate.
- **One recorder per room.** The recorder refuses a second `POST /record` for a room it is recording. Run one instance, or route requests for a room to the same instance.
- **Room size.** The recorder counts toward your plan's room size (Free 10, Pro 25, Business 100).
- **The secret.** Do not give it a name that starts with `NUXT_PUBLIC_`, and do not put it under `runtimeConfig.public`. Nuxt sends those values to the page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set INTERVIEWER_PASSCODE ...` | Put the values in `.env` and restart, or add them to the project's environment variables |
| `wrong passcode` | Type the value of `INTERVIEWER_PASSCODE` |
| Signing in does nothing on `http://` other than localhost | The cookie is `Secure` outside `nuxt dev`: use `https://`, or `localhost` |
| `sign in, or open the link you were sent` | The candidate link was cut off: the part after `#k=` is needed |
| `this interview has ended` | The room finished (webhook); schedule a new interview |
| `Add an Upstash Redis database to the project` | On Vercel, add the Upstash integration (Storage in the project) and redeploy |
| **Set RECORDER_URL and RECORDER_SECRET to record** | Add both to the app's settings and restart |
| **Start recording** stays off | The candidate did not tick the consent box before joining |
| `the recorder did not start: ...` | Check that the recorder runs (`GET /healthz`), that `RECORDER_URL` points to it and that both sides have the same `RECORDER_SECRET` |
| The state stays `starting` | The webhook does not arrive; the recording still runs. Check the endpoint's deliveries in the dashboard |
| The files never show up | Check `APP_URL` of the recorder and its log: `report attempt ... the app answered 401` means the secrets differ |
| `Not saved: ...` under the scorecard | The session expired; sign in again |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
cd recorder && go test ./...
```

`npm test` runs the tests of sign-in, scheduling, both kinds of tokens and their grants, consent, scorecards and the summary, panel recipients, starting the recorder and its report, remove (with a fake REST client) and the webhook (signature, the recorder joining, the room finishing, repeats). `test/api.test.ts` builds the app and calls its routes and pages over HTTP: the session cookie, the token route for both kinds of people, the summary, the recorder's report and a webhook delivery checked on its exact bytes. `go test` checks the recorder's HTTP service (the secret, the room name, one recording per room, the report) and the Matroska writer. No request goes to purpleUMe. `bash ci.sh` runs all of them, the type check and the build, and starts both containers when Docker is there. To check recordings without a player: `RECORDINGS=recordings/interview-<id> go test -run TestRecordings -v` in `recorder/`.

More: [documentation](https://purpleume.com/docs/), [join from a server](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/).
