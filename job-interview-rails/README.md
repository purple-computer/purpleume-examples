# Video job interviews with scorecards and recording, in Rails

The [job-interview](../job-interview/) example written as a Ruby on Rails application. A candidate opens their interview link, checks the camera and microphone, says whether the interview may be recorded, and talks with one or more interviewers. The interviewers score the candidate beside the video and pass notes to each other in a panel chat the candidate never receives. When the candidate agreed, an interviewer starts the recorder: a Go program you run joins the room as a participant, writes every track to a file, and reports the files to the app when the interview ends. purpleUMe does not record rooms; the recording is yours. Ruby has no purpleUMe SDK: a controller signs the tokens with Ruby's `openssl` and calls the REST API with `Net::HTTP`; the pages join with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), pinned by importmap.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The recorder is a participant too, and its minutes count like anyone's. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The pages, `GET /healthz`, and the endpoints the pages, the recorder and purpleUMe call under `/api` |
| [`app/controllers/api/tokens_controller.rb`](app/controllers/api/tokens_controller.rb) | The token: for the candidate with the key of their link, for interviewers by their session; different grants for each |
| [`app/controllers/api/interviews_controller.rb`](app/controllers/api/interviews_controller.rb) | Scheduling, the list, the interviewer page's state, the summary, consent, scorecards, Start recording and Remove (`DELETE /v1/rooms/{room}/participants/{identity}`) |
| [`app/controllers/api/recordings_controller.rb`](app/controllers/api/recordings_controller.rb) | The recorder's report: the files it wrote |
| [`app/controllers/api/webhooks_controller.rb`](app/controllers/api/webhooks_controller.rb) | purpleUMe's webhook: the recorder joined, the room finished |
| [`app/controllers/api/sessions_controller.rb`](app/controllers/api/sessions_controller.rb), [`app/models/keys.rb`](app/models/keys.rb) | A stand-in sign-in for interviewers (name and passcode, signed cookie), and the key of the candidate's link |
| [`app/models/interview_store.rb`](app/models/interview_store.rb), [`app/models/recorder.rb`](app/models/recorder.rb) | Interviews, scorecards and recordings in `Rails.cache` (Redis), and the calls to the recorder |
| [`lib/purpleume/`](lib/purpleume) | The token signed with Ed25519 from the API key secret, the REST call, and the webhook signature |
| [`app/views/pages/`](app/views/pages), [`app/javascript/`](app/javascript) | The pages (sign-in and the list, the interviewer's room, the candidate's room, the summary) |
| [`recorder/main.go`](recorder/main.go) | The recorder: `POST /record`, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc) and a subscribe-only token, leaves when the room is empty, reports the files |
| [`recorder/record.go`](recorder/record.go), [`recorder/mkv.go`](recorder/mkv.go) | Writing each track to Matroska (`.mkv`) without encoding again, from the [go-recorder](../go-recorder/) example |
| [`test/`](test) | Tests of the token (against the SDKs' test vectors), the routes, the webhook signature and the interview store, and of the panel's recipients (`test/js`) |
| [`Dockerfile`](Dockerfile), [`recorder/Dockerfile`](recorder/Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | Both containers (the app with Puma), the Render Blueprint for the three services, the Railway settings of the app, and the checks of both parts |

## Run it

You need a purpleUMe account, Ruby 3.3 or later with Bundler, and Go 1.26 or later for the recorder. Redis is optional on your computer.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create the two `.env` files:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/job-interview-rails
   cp .env.example .env
   cp recorder/.env.example recorder/.env
   ```

3. In `.env`, put the secret as `PURPLEUME_API_SECRET`, choose an `INTERVIEWER_PASSCODE` of 12 or more characters, and a `RECORDER_SECRET` of 16 or more. In `recorder/.env`, put the same API key secret and the same `RECORDER_SECRET`, and `APP_URL=http://localhost:3000`.
4. Start the recorder in one terminal and the app in another:

   ```sh
   cd recorder && go run .
   ```

   ```sh
   bundle install
   bin/rails server
   ```

5. Open http://localhost:3000, sign in with a name and the passcode, and schedule an interview. Copy the candidate link and open it in a private window; tick the consent box and join. Open the interview from the list, and click **Join the interview**. Sign in from a second browser to be a second interviewer. Use headphones or mute the speakers.
6. Write in the panel chat, score the candidate, and click **Start recording**. The candidate sees **Recording**. When everyone has left, the recorder waits 30 seconds, closes its files in `recorder/recordings/interview-<id>/` and reports them; the summary page lists them.

Without `PURPLEUME_WEBHOOK_SECRET` everything works except that interviews are not marked finished, and the recording's state stays `starting` until the files are reported; see [Webhooks](#webhooks). The application needs no database and no JavaScript build: importmap serves `@purpleume/rtc` from [`vendor/javascript`](vendor/javascript). Without `REDIS_URL` the interviews live in the memory of the one server process.

## How it works

1. **Two kinds of people, two kinds of tokens.** `TokensController` checks who asks. A signed-in interviewer gets `interviewer-<uuid>` from their cookie, with camera, microphone and `message: true`. The candidate proves their link with its key (an HMAC of the interview id, made by the server and stored nowhere) and gets `candidate-<id>` with camera and microphone and `message: false`. Both are signed on this server with `Purpleume::Token.mint`, an EdDSA JWT with a key derived from the API key secret, as the [concepts page](https://purpleume.com/docs/concepts/) describes; the tests compare it with the SDKs' test vectors. The room name, `interview-<id>`, always comes from the interview record. The key is after `#` in the link, so it never reaches the server with the page request or its logs.
2. **Interviewers.** The cookie holds the identity, the name and the expiry with an HMAC made with a key derived from your API key secret ([`Keys`](app/models/keys.rb)). The interviewer routes answer 401 without it, and the interviewer pages go back to the sign-in form. The cookie is HttpOnly and `SameSite=Lax`, so the routes under `/api` need no CSRF token. Rails' `rate_limit` allows ten passcode tries per address in ten minutes, and 120 requests a minute on `/api`.
3. **Panel chat.** Lines go out with `room.sendMessage(text, { topic: 'panel', to })`, where `to` lists the other interviewers in the room. A message without `to` goes to everyone, so when no other interviewer is there the box is disabled instead. The candidate's token cannot send at all, and the page shows panel lines only with a `from`.
4. **Scorecards.** Each interviewer's scores (1 to 5 for four criteria) and notes are saved 0.7 seconds after the last change, under their own identity, by a `PUT` route that only accepts known criteria and whole scores. Changes to one interview happen under a lock on it (`Rails.cache.write(..., unless_exist: true)`, which is `SET NX` on Redis), so two interviewers saving at once do not overwrite each other. The candidate has no route that reads them. The summary averages each criterion over the interviewers who scored it.
5. **Consent, then recording.** The candidate's tick is stored with its time. **Start recording** is refused until it is there, then [`Recorder`](app/models/recorder.rb) calls the recorder's `POST /record` with `Net::HTTP` and `RECORDER_SECRET` as a Bearer token.
6. **The recorder.** It mints its own token for the room (`recorder`, publish `false`, subscribe `true`, no messages), joins with `rtc.Connect`, and writes each subscribed track to its own `.mkv` file, Opus for audio and VP8 or H.264 for video as they arrive, nothing encoded again. Both pages hide the recorder's tile and show **Recording** while it is in the room. It leaves 30 seconds after the last person left, and posts the list of files to `/api/recordings` with the same secret, which the controller compares in constant time.
7. **Webhooks.** `participant.joined` for the identity `recorder` turns the state from `starting` to `recording`; `room.finished` marks the interview finished, after which no more tokens are given for it. The signature is checked with `Purpleume::Webhook.verify` on `request.raw_post`, and each event id is applied once.
8. **Remove.** An interviewer can remove anyone else from the room with `DELETE /v1/rooms/{room}/participants/{identity}` (without a ban, so a candidate who was removed by mistake can join again).

## Webhooks

1. Deploy the app, or start a tunnel to port 3000, for example `cloudflared tunnel --url http://localhost:3000`.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `room.finished`.
3. Put its signing secret (`whsec_...`) in `.env` (or the service's variables) as `PURPLEUME_WEBHOOK_SECRET`.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets, and runs Puma as user `app` on `$PORT` (8080 by default). The recorder has its own [`Dockerfile`](recorder/Dockerfile). Both answer `GET /healthz`.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `job-interview-rails/render.yaml`. It creates the app, a Key Value (Redis) instance with `REDIS_URL` set from it, and the recorder, and asks for the secrets. Set `RECORDER_URL` of the app to the recorder's `https://` address, `APP_URL` of the recorder to the app's, and the same `RECORDER_SECRET` on both.
- **Railway.** Create a service from this repository with the root directory `job-interview-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database and set `REDIS_URL` to `${{Redis.REDIS_URL}}`. Create a second service with the root directory `job-interview-rails/recorder`, which has its own Dockerfile. Set the variables of `.env.example` and `recorder/.env.example` on each, keep one replica of the recorder, and give both a public domain.

Then add the webhook as described in [Webhooks](#webhooks).

## Before you go live

- **Sign-in.** `INTERVIEWER_PASSCODE` and the name field stand in for your sign-in. Use your own accounts (Rails' authentication generator, for example) in place of `SessionsController` and `Keys`, and check that the interviewer is on this interview's panel in the token, scorecard, record and remove routes.
- **Where the interviews live.** `Rails.cache` keeps them for 30 days. Set `REDIS_URL` with the `noeviction` policy (the Render Blueprint does); for records you must keep, move them to your database.
- **Where the files go.** The recorder writes to its own disk; on a container host that disk is lost on every deploy. Upload each file to your storage in `recordRoom` after the files are closed, and report the storage keys instead of the names. Keep recordings only as long as your hiring process needs them, and let candidates ask for them to be deleted.
- **Consent.** Show the candidate what you record and why before the interview, and keep the stored time of their consent with the interview. The candidate sees **Recording** for as long as the recorder is in the room.
- **The candidate link.** It works until the interview is finished. Send it only to the candidate; anyone with it joins as the candidate.
- **One recorder per room.** The recorder refuses a second `POST /record` for a room it is recording. Run one instance, or route requests for a room to the same instance.
- **Room size.** The recorder counts toward your plan's room size (Free 10, Pro 25, Business 100).
- **Proxies.** `request.remote_ip` trusts the `X-Forwarded-For` of the platform's proxy, so the rate limits count real addresses, and `config.assume_ssl` marks the cookie `Secure`. Behind your own proxy, add its address to `config.action_dispatch.trusted_proxies`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **The secrets.** They stay in the server's environment and are never written into the pages.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` or `Set INTERVIEWER_PASSCODE ...` | Put the values in `.env` and restart, or add them to the service's environment variables |
| `PURPLEUME_API_SECRET is not an API key secret` in the log | Copy the whole secret, starting with `pum_sk_` |
| `Connection refused - connect(2) for 127.0.0.1:6379` in the log | `REDIS_URL` points at a Redis that is not running. Start it, or remove `REDIS_URL` on your computer |
| `wrong passcode` | Type the value of `INTERVIEWER_PASSCODE` |
| `sign in, or open the link you were sent` | The candidate link was cut off: the part after `#k=` is needed |
| `this interview has ended` | The room finished (webhook); schedule a new interview |
| **Set RECORDER_URL and RECORDER_SECRET to record** | Add both to the app's settings and restart |
| **Start recording** stays off | The candidate did not tick the consent box before joining |
| `the recorder did not start: ...` | Check that the recorder runs (`GET /healthz`), that `RECORDER_URL` points to it and that both sides have the same `RECORDER_SECRET` |
| The state stays `starting` | The webhook does not arrive; the recording still runs. Check the endpoint's deliveries in the dashboard |
| The files never show up | Check `APP_URL` of the recorder and its log: `report attempt ... the app answered 401` means the secrets differ |
| `Not saved: ...` under the scorecard | The session expired; sign in again |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `too many requests, slow down` | More than 120 requests a minute from one address. Wait a little |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
node --test test/js/panel.test.mjs
cd recorder && go test ./...
```

`bin/rails test` runs the tests of the token against the SDKs' test vectors, sign-in and its rate limit, scheduling, both kinds of tokens and their grants, consent, scorecards and the summary, starting the recorder (with a stand-in for it) and its report, remove (with a stand-in for purpleUMe's REST API), the webhook (signature, the recorder joining, the room finishing, repeats) and the interview store, with the cache in memory. The Node.js test checks the panel's recipients. `go test` checks the recorder's HTTP service (the secret, the room name, one recording per room, the report) and the Matroska writer. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs all three, then builds both images and checks `GET /healthz`. To check recordings without a player: `RECORDINGS=recordings/interview-<id> go test -run TestRecordings -v` in `recorder/`.

More: [documentation](https://purpleume.com/docs/), [join from a server](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [concepts](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/).
