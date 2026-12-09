# Telehealth video visits with Express

A clinician creates a visit and sends the patient a link. The patient opens it, checks their camera and microphone, and goes to the waiting room. The clinician sees them arrive in the lobby and presses **Admit**; only then does the server mint the patient's token, and it sends it down the event stream the waiting page holds open. The patient's page joins at once, and the two talk on camera with a chat beside the video. **End visit** closes the room. Everything runs in one Express server, with Server-Sent Events for the waiting room and the lobby.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of visits a month during the beta** (a patient and a clinician, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: the clinic's routes under `/api/clinic` (passcode cookie), the patient's link and waiting room, admitting, the tokens, ending a visit, the webhook and `GET /healthz` |
| [`visits.mjs`](visits.mjs) | The visits, their links and the patient sessions, in memory |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/clinic.html`](public/clinic.html), [`public/clinic.js`](public/clinic.js) | The clinic at `/clinic`: sign in, create a visit, the lobby, Admit, the visit and End visit |
| [`public/visit.html`](public/visit.html), [`public/visit.js`](public/visit.js) | The patient's page at `/visit`: the device check, the network check, the waiting room and the visit |
| [`public/call.js`](public/call.js) | The visit for both sides with `@purpleume/rtc`: the videos, mute, camera off, the chat and the reconnecting notice |
| [`test/`](test) | Tests of the routes, the event streams, the webhook and the visits, with a made-up secret and a fake REST client |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-express
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `CLINICIAN_PASSCODE`. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/clinic, type the passcode and sign in. Type a patient's name and press **Create a visit**; the page shows the patient's link.
5. Open the link in a private window. Allow the camera and microphone, then press **Go to the waiting room**.
6. In the clinic, the patient now shows as waiting. Press **Admit**.

Use headphones or mute the speakers, or the two windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `telehealth-express/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, `CLINICIAN_PASSCODE` and `PURPLEUME_WEBHOOK_SECRET` (leave it empty if you do not use the webhook), builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `telehealth-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `CLINICIAN_PASSCODE` and `TRUST_PROXY=1` in the service's variables, keep one replica, and give it a public domain.

### The webhook (optional)

The lobby shows when the visit started and ended and when the patient left, as purpleUMe saw it. In the dashboard, add a webhook endpoint with the URL `https://<your server>/webhooks/purpleume` and the events `room.started`, `room.finished`, `participant.joined` and `participant.left`, and put its signing secret (`whsec_...`) in `PURPLEUME_WEBHOOK_SECRET`. Without it the visits work the same; the lobby only lacks those times.

## How it works

1. **The visit and the link.** **Create a visit** posts the patient's name to `/api/clinic/visits`. The server makes a visit with its own room, `visit-<uuid>`, and a random key for the link `/v/<key>`; it keeps only a hash of the key.
2. **Opening the link.** `GET /v/<key>` starts a patient session in an `HttpOnly` cookie and redirects to `/visit`, so the key leaves the address bar. Opening the link again starts a new session and ends the earlier one, so a forwarded link does not let two people in.
3. **The waiting room.** After the device check, the page opens an `EventSource` on `/api/visit/events`. While that stream is open the patient is waiting; the lobby, which has its own stream on `/api/clinic/events`, gets the whole list again on every change. Closing the page closes the stream, and the patient is no longer waiting. Both streams send a comment line every 20 seconds so that proxies keep them open, and `EventSource` reconnects by itself; the server then sends the current state again.
4. **Admitting.** **Admit** posts to `/api/clinic/visits/:id/admit`. Only a visit whose patient is in the waiting room can be admitted. The server mints the patient's token and writes it to the waiting stream as an `admitted` event, and returns the clinician's token in the answer. The patient's page never asks for a token before this; the open stream is the waiting room.
5. **Tokens.** Both come from `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl: 600, grants })`, for that visit's room only, with the identities `patient` and `clinician` and the sources `camera` and `microphone`. Each side passes `getToken` to `Room.connect`; the patient's refresh route, `/api/visit/token`, checks again that the visit is admitted.
6. **The visit.** Both publish the camera and the microphone. The other side's video arrives in `trackSubscribed`; when a connection drops, the `reconnecting` event shows a notice until it is back. The chat goes through `room.sendMessage` on the topic `chat`; right after joining, the message channel can still be opening, so the first send is retried on `not_connected`.
7. **Ending.** **End visit** posts to `/api/clinic/visits/:id/end`. The server marks the visit finished, tells the patient's page on its stream, and closes the room with `rooms.close`, which disconnects both sides. The link stops working.

## Before you go live

- **One process.** The visits and the open event streams live in one Node process and are lost on restart. Run a single instance. To run more, keep the visits in a database and relay the `admitted` and `ended` events between instances, for example with Redis pub/sub, or send each visit's requests to the same instance.
- **Clinicians' sign-in.** `CLINICIAN_PASSCODE` is one passcode for the whole clinic, in place of a real sign-in. Put the clinic behind your own login (`requireClinician` in [`app.mjs`](app.mjs)), give each visit its clinician, and check in `admit`, `token` and `end` that the visit is theirs.
- **The link.** Anyone with the link can wait in the waiting room until the visit ends, and the clinician decides who is admitted by the name and the video. If the patient has an account with you, have them sign in instead and take the visit from their account.
- **Records.** Visits are forgotten 24 hours after they were created. Keep the visit, the times from the webhook and any notes in your own system, under the rules that apply to health records where you work.
- **Moderation.** Between a clinician and their patient, project-wide moderation may not be what you want. Check the project's moderation setting before you go live.
- **Proxies.** Event streams must not be buffered. Render and Railway pass them through; behind nginx, the server's `X-Accel-Buffering: no` header turns buffering off. Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself; then the rate limits count real addresses, the links are `https`, and the cookies are marked `Secure`.
- **The secret.** It stays in the server's environment. The pages never see it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `the patient is not in the waiting room` | The patient closed the page or lost the connection. Their page goes back to the waiting room when they open it again |
| `This link is not valid` on the patient's page | The visit has ended or expired. Create a new visit |
| The patient never appears in the lobby | Check that a proxy does not buffer `/api/visit/events`. The patient's page says `Connection to the clinic lost` when the stream drops |
| `too many requests, slow down` | One IP address sent more than 120 requests in a minute. Wait, or change the limit in [`app.mjs`](app.mjs) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a made-up secret: the clinician's passcode and cookie, the patient's link and cookie, admitting only a patient whose waiting stream is open, the token arriving on that stream, the tokens' rooms, identities and sources, a closed waiting page, a link opened twice, ending a visit, the webhook's signature, repeats and times, and the visits. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
