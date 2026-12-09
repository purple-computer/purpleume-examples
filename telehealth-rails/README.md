# Video visits with a waiting room (Ruby on Rails)

The telehealth example written as a Ruby on Rails application. A clinician creates a visit and sends the patient a link. The patient opens it, checks their camera, microphone and network, and goes to the waiting room. The clinician sees them arrive in the lobby and presses **Admit**; only then does the server give the patient a connection token. The two talk on camera with a chat beside the video, and **End visit** closes the room. There is no Ruby SDK: Rails signs the tokens itself with Ruby's `openssl` and closes rooms with `Net::HTTP`, and the pages use [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), pinned with importmap-rails.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of visits a month during the beta** (a patient and a clinician, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The clinic's routes under `/api/clinic`, the patient's link and routes under `/api/visit`, the webhook, and the pages |
| [`app/models/visits.rb`](app/models/visits.rb), [`app/models/visit.rb`](app/models/visit.rb) | The visits, their links and the patients' sessions in `Rails.cache`, changed under one lock (`SET NX` on Redis) |
| [`app/controllers/clinic_controller.rb`](app/controllers/clinic_controller.rb) | Sign-in, creating a visit, the lobby, Admit, the clinician's token and End visit |
| [`app/controllers/patient_controller.rb`](app/controllers/patient_controller.rb) | The link, the waiting room, and the patient's token once they are admitted |
| [`app/models/visit_tokens.rb`](app/models/visit_tokens.rb) | Tokens for the visit's room, with their grants |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb), [`lib/purpleume_api.rb`](lib/purpleume_api.rb) | Local signing without an SDK, and `DELETE /v1/rooms/{room}` with `Net::HTTP` |
| [`app/controllers/purpleume_webhooks_controller.rb`](app/controllers/purpleume_webhooks_controller.rb), [`lib/purpleume_webhook.rb`](lib/purpleume_webhook.rb) | `room.started` and `room.finished`: when each call began and ended (optional) |
| [`app/views/pages/`](app/views/pages), [`app/javascript/`](app/javascript) | The clinic (`/clinic`), the patient's page (`/visit`), and the call for both sides (`call.js`) |
| [`config/importmap.rb`](config/importmap.rb), [`vendor/javascript/@purpleume--rtc.js`](vendor/javascript/@purpleume--rtc.js) | The import map, and `@purpleume/rtc` 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports |
| [`test/`](test/) | Minitest: tokens against the SDK test vectors, webhook signatures against the SDK vectors, the sign-in, the visit from link to end, and the webhook |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container (Puma), the Render Blueprint with Redis, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with OpenSSL 3, and a purpleUMe account. No database, no Node.js.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-rails
   bundle install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `CLINICIAN_PASSCODE`. Load it into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

4. Open http://localhost:3000/clinic, type the passcode and sign in. Type a patient's name and press **Create a visit**; the page shows the patient's link.
5. Open the link in a private window. Allow the camera and microphone, then press **Go to the waiting room**.
6. In the clinic, the patient now shows as waiting. Press **Admit**.

Use headphones or mute the speakers, or the two windows will feed back.

Without `REDIS_URL`, the visits live in the memory of the one `bin/rails server` process, which is enough on your computer.

## How it works

1. **The visit and the link.** **Create a visit** posts the patient's name to `/api/clinic/visits`. `Visits` makes a visit with its own room, `visit-<uuid>`, and a random key for the link `/v/<key>`; it keeps only the SHA-256 of the key. purpleUMe has nothing to create in advance: the room starts when the first of the two joins.
2. **Opening the link.** `GET /v/<key>` starts a patient session in Rails' session cookie and redirects to `/visit`, so the key leaves the address bar. Opening the link again starts a new session and ends the earlier one, so a forwarded link does not let two people in.
3. **The device check.** The patient's page shows the camera, and measures the round trip to purpleUMe with `measureRtt('global')`, which needs no token.
4. **The waiting room.** **Go to the waiting room** makes the page post to `/api/visit/wait` every two seconds. Each post says the patient is still there; a page that stops asking for 15 seconds (the tab was closed) is out of the waiting room. The clinic's lobby asks `/api/clinic/visits` every two seconds and shows who is waiting.
5. **Admit, then the token.** **Admit** posts to `/api/clinic/visits/:id/admit`, which changes `waiting` to `admitted` under the lock, so only a patient who is waiting at that moment is admitted, once. The answer carries the clinician's token. The patient's next `wait` answers `admitted`, and only then does `/api/visit/token` give the patient a token; before that it answers 403.
6. **Tokens.** `VisitTokens.mint` calls `PurpleumeToken.mint_token(secret, room:, identity:, name:, ttl: 600, grants:)` for that visit's room only, with the identities `patient` and `clinician`, the sources `camera` and `microphone`, and the `message` grant for the chat. The browser never names the room or the identity. Each side passes its token route as `getToken` to `Room.connect`, so a reconnect is checked again.
7. **The token without an SDK.** [`lib/purpleume_token.rb`](lib/purpleume_token.rb) follows the [concepts page](https://purpleume.com/docs/concepts/): the key id from the secret, the Ed25519 seed from two HMAC-SHA256 steps, the header and claims written as JSON by hand, the Ed25519 signature from OpenSSL. The tests check it against the purpleUMe SDKs' test vectors, byte for byte.
8. **The visit.** Both publish the camera and the microphone, and show the other side's video from `trackSubscribed`. While the SDK reconnects, the page says so. The chat goes through `room.sendMessage` on the topic `chat`; right after joining, the message channel can still be opening, so a send that fails with `not_connected` is tried again.
9. **Ending.** **End visit** posts to `/api/clinic/visits/:id/end`. The server marks the visit finished and closes the room with `DELETE /v1/rooms/{room}`, which disconnects both sides. The link and the token routes stop working.
10. **CSRF.** The pages send Rails' CSRF token in the `X-CSRF-Token` header. Signing in and out starts a new session, so those answers carry the new token and the clinic page switches to it.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets (the pages' scripts and the SDK), and runs Puma as user `rails` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `telehealth-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, generates `SECRET_KEY_BASE`, and asks for `PURPLEUME_API_SECRET`, `CLINICIAN_PASSCODE` and `PURPLEUME_WEBHOOK_SECRET` (leave the last one empty until you set up the webhook).
- **Railway.** Create a service from this repository with the root directory `telehealth-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `CLINICIAN_PASSCODE`, `SECRET_KEY_BASE` (from `bin/rails secret`) and `TRUST_PROXY=1` in the service's variables. Give it a public domain.

## Webhooks (optional)

The visits work without them. With them, the lobby shows when each call began and ended, as purpleUMe saw it.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume` and the events `room.started` and `room.finished`.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The controller skips Rails' CSRF check, because purpleUMe sends no CSRF token, and verifies the signature over `request.raw_post`, the body exactly as it arrived. Each event id is applied once (a cache entry written only when it does not exist), so a delivery that arrives twice changes nothing.

## Before you go live

- **Clinicians' sign-in.** `CLINICIAN_PASSCODE` is one passcode for the whole clinic, in place of a real sign-in. Put the clinic behind your own login (Rails 8's `bin/rails generate authentication`, or Devise), give each visit its clinician, and check in `admit`, `token` and `finish` that the visit is theirs.
- **The link.** Anyone with the link can wait in the waiting room until the visit ends, and the clinician decides who is admitted by the name and the video. If the patient has an account with you, have them sign in instead and take the visit from their account.
- **Records.** Visits are forgotten seven days after they were created. Keep the visit, the times from the webhook and any notes in your own database, under the rules that apply to health records where you work.
- **Redis.** Set `REDIS_URL` whenever more than one Puma process or server runs. The memory store's lock is not shared between processes, and it forgets the visits on every restart.
- **Moderation.** Between a clinician and their patient, project-wide moderation may not be what you want. Check the project's moderation setting before you go live.
- **IP addresses.** The limits on signing in and on opening links count `request.remote_ip`. Behind Render's or Railway's proxy, Rails takes it from `X-Forwarded-For` only for proxies in private address ranges; if every caller shares one address, add your proxy to `config.action_dispatch.trusted_proxies`.
- **The secret.** It stays in the server's environment. Never put it in a page or the import map.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env`, load it into your shell and restart, or add it to the service's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `Error connecting to Redis` in the log | Check `REDIS_URL`, or leave it empty on your computer |
| `The patient is not in the waiting room.` | The patient closed the page or left the waiting room. They come back by pressing **Go to the waiting room** again |
| `This link does not work any more` | The visit has ended, or the link is wrong. Create a new visit |
| `too many requests, slow down` | More than 10 sign-ins from one IP address in 10 minutes. Wait, or change the limit in [`ClinicController`](app/controllers/clinic_controller.rb) |
| `Too many tries. Wait a few minutes.` | One IP address opened more than 20 links in 10 minutes. Wait, or change the limit in [`PatientController`](app/controllers/patient_controller.rb) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests with a made-up secret, the cache in memory and a stand-in for purpleUMe's REST API: the tokens against the SDK test vectors, the webhook signatures against the SDK vectors, the clinician's passcode, the CSRF check, the patient's link and session, a link opened twice, admitting only a patient who is waiting, no token before admitting, the tokens' rooms, identities and grants, ending a visit and closing its room, and the webhook's signature, repeats and times. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [rooms and tokens](https://purpleume.com/docs/concepts/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
