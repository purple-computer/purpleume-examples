# Webinar with Q&A (Ruby on Rails)

The webinar example written as a Ruby on Rails application. A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. There is no Ruby SDK: Rails signs the tokens itself with Ruby's `openssl` and sends approved questions into the room with `Net::HTTP`, and the page uses [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), pinned with importmap-rails.

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | Joining, the presenters' sign-in, the token, the stage, the votes, the webhook and the pages |
| [`app/models/people.rb`](app/models/people.rb), [`app/controllers/sessions_controller.rb`](app/controllers/sessions_controller.rb) | Who is who: a presenter signed in with `PRESENTER_PASSCODE`, or an attendee who joined with a name, in Rails' session cookie |
| [`app/models/webinar_tokens.rb`](app/models/webinar_tokens.rb) | A token for the webinar room by role: presenters publish camera, microphone and screen; attendees `publish: false` with the `message` grant |
| [`app/controllers/stage_controller.rb`](app/controllers/stage_controller.rb) | The token, approving (`POST /api/stage`, sent with `POST /v1/rooms/{room}/messages` on the topic `stage`) and one upvote per identity (`POST /api/vote`, topic `votes`) |
| [`app/models/stage.rb`](app/models/stage.rb), [`app/models/cache_lock.rb`](app/models/cache_lock.rb) | The questions on stage and the voters in `Rails.cache`, changed under one lock (`SET NX` on Redis) |
| [`app/controllers/purpleume_webhooks_controller.rb`](app/controllers/purpleume_webhooks_controller.rb), [`app/models/attendance.rb`](app/models/attendance.rb) | `participant.joined` and `participant.left`, and each attendee's visits added up (optional) |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb), [`lib/purpleume_api.rb`](lib/purpleume_api.rb), [`lib/purpleume_webhook.rb`](lib/purpleume_webhook.rb) | Local signing without an SDK, the REST calls with `Net::HTTP`, and the webhook signature |
| [`app/views/pages/webinar.html.erb`](app/views/pages/webinar.html.erb), [`app/javascript/webinar.js`](app/javascript/webinar.js) | The page: `Room.connect(token, { getToken, messages: true })`, Share slides (`publishScreen`), the question box and the presenters' queue |
| [`app/views/pages/join.html.erb`](app/views/pages/join.html.erb), [`app/views/pages/presenter.html.erb`](app/views/pages/presenter.html.erb), [`app/javascript/join.js`](app/javascript/join.js) | The join form and the presenters' sign-in |
| [`config/importmap.rb`](config/importmap.rb), [`vendor/javascript/@purpleume--rtc.js`](vendor/javascript/@purpleume--rtc.js) | The import map, and `@purpleume/rtc` 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports |
| [`test/`](test/) | Minitest: tokens against the SDK test vectors, webhook signatures against the SDK vectors, the roles, approving, voting and the attendance |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container (Puma), the Render Blueprint with Redis, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with OpenSSL 3, and a purpleUMe account. No database, no Node.js.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar-rails
   bundle install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `PRESENTER_PASSCODE`. Load it into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

4. Open http://localhost:3000, click **Sign in as a presenter**, and sign in with your name and the passcode: your camera goes live. Press **Share slides** and pick a tab or window.
5. In a private window (or another browser), join with a name. You see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back.

Without `REDIS_URL`, the stage and the attendance live in the memory of the one `bin/rails server` process, which is enough on your computer.

## How it works

1. **Roles in the token.** `POST /api/token` reads who the visitor is from the session, never from the request body, and mints a token for the room `WEBINAR_ROOM`. A presenter gets `sources: ["camera", "microphone", "screen"]`; an attendee gets `publish: false`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-<id>`, `attendee-<random id>`), so every page can tell who presents.
2. **The token without an SDK.** [`lib/purpleume_token.rb`](lib/purpleume_token.rb) follows the [concepts page](https://purpleume.com/docs/concepts/): the key id from the secret, the Ed25519 seed from two HMAC-SHA256 steps, the header and claims written as JSON by hand, the Ed25519 signature from OpenSSL. The tests check it against the purpleUMe SDKs' test vectors, byte for byte.
3. **Joining.** The join form posts the name to `/api/attendee` with Rails' CSRF token in a header, so another site's page cannot make a browser join under a name it chose. The server starts a new session with the attendee's random id and name, in Rails' signed and encrypted cookie (`HttpOnly`, `SameSite=Lax`).
4. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page trusts `from.identity`, which purpleUMe fills in, and shows the asker's name from the token. Just after messages open, a send can fail with `not_connected`; the page tries once more.
5. **Approve.** A presenter's **Approve** posts the question to `/api/stage`, which checks that the person presents, saves it under the lock and then sends it to the room with `POST /v1/rooms/{room}/messages` (`topic: "stage"`). Every page, the presenters' included, adds it to the list; other presenters drop it from their queue. A second approval of the same question sends nothing. **Dismiss** only removes it from that presenter's queue.
6. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics.
7. **Upvotes.** `/api/vote` adds the voter's identity to the question's voters under the same lock, so each person counts once, and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage`.
8. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified over `request.raw_post`, applied once per event id and kept. Presenters open **Attendance** to see who came and for how long.
9. **Simulcast.** Presenters' cameras are sent in several layers, and each attendee receives the one their connection can take, without any code here.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets (the pages' scripts and the SDK), and runs Puma as user `rails` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `webinar-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, generates `SECRET_KEY_BASE`, and asks for `PURPLEUME_API_SECRET`, `PRESENTER_PASSCODE` and `PURPLEUME_WEBHOOK_SECRET` (leave the last one empty until you set up the webhook).
- **Railway.** Create a service from this repository with the root directory `webinar-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `PRESENTER_PASSCODE`, `SECRET_KEY_BASE` (from `bin/rails secret`) and `TRUST_PROXY=1` in the service's variables. Give it a public domain.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the application, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The controller skips Rails' CSRF check, because purpleUMe sends no CSRF token, and verifies the signature over `request.raw_post`, the body exactly as it arrived.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in `SessionsController#join` (or require a sign-in for attendees too) before the session is set; the token route only trusts the session.
- **Presenters' sign-in.** `PRESENTER_PASSCODE` is one passcode for every presenter, in place of a real sign-in. Put the presenters behind your own login (Rails 8's `bin/rails generate authentication`, or Devise) and take their identity from your user id.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Save questions in your database if you need a record, or if presenters may reload.
- **Redis.** Set `REDIS_URL` whenever more than one Puma process or server runs. The memory store's lock is not shared between processes, and it forgets everything on every restart. The stage is kept for seven days and the attendance for thirty; copy them to your database if you need them longer.
- **IP addresses.** The limits on signing in and joining count `request.remote_ip`. Behind Render's or Railway's proxy, Rails takes it from `X-Forwarded-For` only for proxies in private address ranges; if every caller shares one address, add your proxy to `config.action_dispatch.trusted_proxies`.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** It stays in the server's environment. Never put it in a page or the import map.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` in the log, `Could not join` on the page | Put the secret in `.env`, load it into your shell and restart, or add it to the service's environment variables |
| `Set PRESENTER_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `wrong passcode` | Type the passcode from `PRESENTER_PASSCODE` |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| `Error connecting to Redis` in the log | Check `REDIS_URL`, or leave it empty on your computer |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `too many requests, slow down` | More than 10 sign-ins or 20 joins from one IP address in 10 minutes. Wait, or change the limits in [`SessionsController`](app/controllers/sessions_controller.rb) |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests with a made-up secret, the cache in memory and a stand-in for purpleUMe's REST API: the tokens against the SDK test vectors, the webhook signatures against the SDK vectors, the grants by role, the session deciding the role whatever the body says, joining with a name, the CSRF check, the presenters' passcode and a changed passcode, approving (presenters only, checked keys, sent once, a room that is not open), one vote per identity, and the webhook and the attendance page (signature, a changed body, repeats, other rooms, visits added up). They need neither Redis nor a purpleUMe account.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
