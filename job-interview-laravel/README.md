# Video job interviews with scorecards and recording, in Laravel

The [job-interview](../job-interview/) example written as a Laravel application. A candidate opens their interview link, checks the camera and microphone, says whether the interview may be recorded, and talks with one or more interviewers. The interviewers score the candidate beside the video and pass notes to each other in a panel chat the candidate never receives. When the candidate agreed, an interviewer starts the recorder: a Go program you run joins the room as a participant, writes every track to a file, and reports the files to the app when the interview ends. purpleUMe does not record rooms; the recording is yours.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The recorder is a participant too, and its minutes count like anyone's. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The endpoints the pages call, with their middleware, and the pages |
| [`app/Http/Controllers/TokenController.php`](app/Http/Controllers/TokenController.php) | The token: for the candidate with the key of their link, for interviewers by their session; different grants for each |
| [`app/Http/Controllers/InterviewController.php`](app/Http/Controllers/InterviewController.php) | Scheduling, the list, the interviewer page's state, the summary, consent, scorecards, Start recording and Remove (`participants->remove`) |
| [`app/Http/Controllers/RecorderReportController.php`](app/Http/Controllers/RecorderReportController.php) | The recorder's report: the files it wrote |
| [`app/Http/Controllers/PurpleumeWebhookController.php`](app/Http/Controllers/PurpleumeWebhookController.php) | purpleUMe's webhook: the recorder joined, the room finished |
| [`app/Http/Controllers/SessionController.php`](app/Http/Controllers/SessionController.php), [`app/Services/Keys.php`](app/Services/Keys.php), [`app/Http/Middleware/SignedIn.php`](app/Http/Middleware/SignedIn.php) | A stand-in sign-in for interviewers (name and passcode, signed cookie), and the key of the candidate's link |
| [`app/Services/Interviews.php`](app/Services/Interviews.php), [`app/Services/Recorder.php`](app/Services/Recorder.php) | Interviews, scorecards and recordings in Laravel's cache, and the calls to the recorder |
| [`resources/views/`](resources/views/), [`resources/js/`](resources/js/) | The pages (sign-in and the list, the interviewer's room, the candidate's room, the summary) with `@purpleume/rtc` bundled by Vite |
| [`recorder/main.go`](recorder/main.go) | The recorder: `POST /record`, joins with the [Go rtc package](https://github.com/purple-computer/purpleume-go-sdk/tree/rtc/v0.1.0-beta.1/rtc) and a subscribe-only token, leaves when the room is empty, reports the files |
| [`recorder/record.go`](recorder/record.go), [`recorder/mkv.go`](recorder/mkv.go) | Writing each track to Matroska (`.mkv`) without encoding again, from the [go-recorder](../go-recorder/) example |
| [`Dockerfile`](Dockerfile), [`recorder/Dockerfile`](recorder/Dockerfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | Both containers (the app with [FrankenPHP](https://frankenphp.dev/)), Compose with Redis, the Render Blueprint for the three services, the Railway settings of the app, and the checks of both parts |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later, Go 1.26 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create the two `.env` files:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/job-interview-laravel
   cp .env.example .env
   cp recorder/.env.example recorder/.env
   ```

3. In `.env`, put the secret as `PURPLEUME_API_SECRET`, choose an `INTERVIEWER_PASSCODE` of 12 or more characters, and a `RECORDER_SECRET` of 16 or more. In `recorder/.env`, put the same API key secret and the same `RECORDER_SECRET`, and `APP_URL=http://localhost:8000`.
4. Start everything with Docker (the app, Redis and the recorder):

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer, the recorder in one terminal and the app in another:

   ```sh
   cd recorder && go run .
   ```

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

5. Open http://localhost:8000, sign in with a name and the passcode, and schedule an interview. Copy the candidate link and open it in a private window; tick the consent box and join. Open the interview from the list, and click **Join the interview**. Sign in from a second browser to be a second interviewer. Use headphones or mute the speakers.
6. Write in the panel chat, score the candidate, and click **Start recording**. The candidate sees **Recording**. When everyone has left, the recorder waits 30 seconds, closes its files in `recorder/recordings/interview-<id>/` and reports them; the summary page lists them.

Without `PURPLEUME_WEBHOOK_SECRET` everything works except that interviews are not marked finished; see [Webhooks](#webhooks). The application needs no database and no `APP_KEY`: the interviews live in Redis.

## How it works

1. **Two kinds of people, two kinds of tokens.** `TokenController` checks who asks. A signed-in interviewer gets `interviewer-<uuid>` from their cookie, with camera, microphone and `message: true`. The candidate proves their link with its key (an HMAC of the interview id, made by the server and stored nowhere) and gets `candidate-<id>` with camera and microphone and `message: false`. Both are signed locally with `$tokens->mint(...)` and `new Grants(...)`. The room name, `interview-<id>`, always comes from the interview record. The key is after `#` in the link, so it never reaches the server with the page request or its logs.
2. **Interviewers.** The `signed-in` middleware reads the cookie (identity, name and expiry with an HMAC made with a key derived from your API key secret) on the interviewer routes and pages. The cookie is HTTP-only and `SameSite=Lax`, so the routes under `/api` need no CSRF token. Sign-in has a named rate limiter (`throttle:sign-in`, ten tries per address in ten minutes).
3. **Panel chat.** Lines go out with `room.sendMessage(text, { topic: 'panel', to })`, where `to` lists the other interviewers in the room. A message without `to` goes to everyone, so when no other interviewer is there the box is disabled instead. The candidate's token cannot send at all, and the page shows panel lines only with a `from`.
4. **Scorecards.** Each interviewer's scores (1 to 5 for four criteria) and notes are saved 0.7 seconds after the last change, under their own identity, by a `PUT` route that only accepts known criteria and whole scores. Changes to one interview happen under `Cache::lock`, so two interviewers saving at once do not overwrite each other. The candidate has no route that reads them. The summary averages each criterion over the interviewers who scored it.
5. **Consent, then recording.** The candidate's tick is stored with its time. **Start recording** is refused until it is there, then `Recorder` calls the recorder's `POST /record` with Laravel's HTTP client and `RECORDER_SECRET` as a Bearer token.
6. **The recorder.** It mints its own token for the room (`recorder`, publish `false`, subscribe `true`, no messages), joins with `rtc.Connect`, and writes each subscribed track to its own `.mkv` file, Opus for audio and VP8 or H.264 for video as they arrive, nothing encoded again. Both pages hide the recorder's tile and show **Recording** while it is in the room. It leaves 30 seconds after the last person left, and posts the list of files to `/api/recordings` with the same secret, which the controller compares in constant time.
7. **Webhooks.** `participant.joined` for the identity `recorder` turns the state from `starting` to `recording`; `room.finished` marks the interview finished, after which no more tokens are given for it. The signature is checked with `Webhook::verify` on `$request->getContent()`, and each event id is applied once (`Cache::add`).
8. **Remove.** An interviewer can remove anyone else from the room with `$client->participants->remove($room, $identity)` (without a ban, so a candidate who was removed by mistake can join again).

## Webhooks

1. Deploy the app, or start a tunnel to port 8000, for example `cloudflared tunnel --url http://localhost:8000`.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `room.finished`.
3. Put its signing secret (`whsec_...`) in `.env` (or the service's variables) as `PURPLEUME_WEBHOOK_SECRET`.

The route is in `routes/api.php`, which has no CSRF check.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages' scripts with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). The recorder has its own [`Dockerfile`](recorder/Dockerfile). Both answer `GET /healthz`.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `job-interview-laravel/render.yaml`. It creates the app, a Key Value (Redis) instance with `REDIS_URL` set from it, and the recorder, and asks for the secrets. Set `RECORDER_URL` of the app to the recorder's `https://` address, `APP_URL` of the recorder to the app's, and the same `RECORDER_SECRET` on both.
- **Railway.** Create a service from this repository with the root directory `job-interview-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database and set `REDIS_URL` to `${{Redis.REDIS_URL}}`. Create a second service with the root directory `job-interview-laravel/recorder`, which has its own Dockerfile. Set the variables of `.env.example` and `recorder/.env.example` on each, keep one replica of the recorder, and give both a public domain.

Then add the webhook as described in [Webhooks](#webhooks).

## Before you go live

- **Sign-in.** `INTERVIEWER_PASSCODE` and the name field stand in for your sign-in. Use Laravel's authentication (a starter kit, for example) in place of `SessionController` and the `signed-in` middleware, and check that the interviewer is on this interview's panel in the token, scorecard, record and remove routes.
- **Where the interviews live.** Laravel's cache keeps them for 30 days. Keep `CACHE_STORE=redis` with `maxmemoryPolicy: noeviction`; for records you must keep, move them to your database.
- **Where the files go.** The recorder writes to its own disk; on a container host that disk is lost on every deploy. Upload each file to your storage in `recordRoom` after the files are closed, and report the storage keys instead of the names. Keep recordings only as long as your hiring process needs them, and let candidates ask for them to be deleted.
- **Consent.** Show the candidate what you record and why before the interview, and keep the stored time of their consent with the interview. The candidate sees **Recording** for as long as the recorder is in the room.
- **The candidate link.** It works until the interview is finished. Send it only to the candidate; anyone with it joins as the candidate.
- **One recorder per room.** The recorder refuses a second `POST /record` for a room it is recording. Run one instance, or route requests for a room to the same instance.
- **Room size.** The recorder counts toward your plan's room size (Free 10, Pro 25, Business 100).
- **Proxies.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` and `X-Forwarded-Proto` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **The secrets.** They stay in the server's environment. Do not give them a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` or `Set INTERVIEWER_PASSCODE ...` | Put the values in `.env` and restart, or add them to the service's environment variables |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `CACHE_STORE=file` for one `php artisan serve` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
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
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
npm install
npm test
cd recorder && go test ./...
```

`php artisan test` runs the tests of sign-in and its rate limit, scheduling, both kinds of tokens and their grants, consent, scorecards and the summary, starting the recorder (with `Http::fake`) and its report, remove (with a stand-in for purpleUMe's REST API) and the webhook (signature, the recorder joining, the room finishing, repeats), with the cache in memory. `npm test` checks the panel's recipients. `go test` checks the recorder's HTTP service (the secret, the room name, one recording per room, the report) and the Matroska writer. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs all three, then builds the pages. To check recordings without a player: `RECORDINGS=recordings/interview-<id> go test -run TestRecordings -v` in `recorder/`.

More: [documentation](https://purpleume.com/docs/), [join from a server](https://purpleume.com/docs/join-from-server/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/).
