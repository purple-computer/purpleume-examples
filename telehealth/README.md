# Online clinic visits in Next.js

A clinician signs in, creates a visit and sends the patient its link. The patient opens it, checks the camera, the microphone and the round trip to purpleUMe, and goes to the waiting room. The clinician sees them waiting and for how long, presses **Admit**, and both are in a two-person video call with a chat beside the video. **End visit** closes the room. The waiting room is the app's own state: the server mints the patient's token only after the clinician has admitted that patient, so nobody can enter the visit early. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

The same use case in other stacks: [Express](../telehealth-express), [Angular](../telehealth-angular), [Django](../telehealth-django), [Laravel](../telehealth-laravel).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting costs nothing: the patient joins the room only once admitted. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth&project-name=telehealth&repository-name=telehealth&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20clinicians&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the visits, and asks for two values: your API key secret and the clinicians' passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/visits/[id]/token/route.ts`](app/api/visits/[id]/token/route.ts) | `POST`: the patient's token, only when the cookie's patient owns the visit and the clinician has admitted them; 403 before, 410 after End visit |
| [`app/api/visits/[id]/check-in/route.ts`](app/api/visits/[id]/check-in/route.ts), [`status/route.ts`](app/api/visits/[id]/status/route.ts) | The patient arrives (the server makes the identity and keeps it in a signed cookie), then asks for the visit's status while waiting |
| [`app/api/clinic/visits/route.ts`](app/api/clinic/visits/route.ts) | `GET` the visits with who is waiting, `POST` a new visit link; clinicians only |
| [`app/api/clinic/visits/[id]/admit/route.ts`](app/api/clinic/visits/[id]/admit/route.ts), [`end/route.ts`](app/api/clinic/visits/[id]/end/route.ts), [`token/route.ts`](app/api/clinic/visits/[id]/token/route.ts) | Admit the waiting patient; End visit (closes the room with the REST API); the clinician's token |
| [`app/api/clinic/sign-in/route.ts`](app/api/clinic/sign-in/route.ts), [`sign-out/route.ts`](app/api/clinic/sign-out/route.ts) | The clinician passcode and cookie |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | Optional: `room.started` and `room.finished` noted on the visit |
| [`lib/visits.ts`](lib/visits.ts) | The visits and their status: `open`, `waiting`, `admitted`, `ended` |
| [`lib/kv.ts`](lib/kv.ts) | The visits in memory on your computer, in Upstash Redis when it is deployed |
| [`app/visit/[id]/patient.tsx`](app/visit/[id]/patient.tsx) | Client Component: the pre-visit check with `measureRtt`, the waiting room, then the visit |
| [`app/clinic/page.tsx`](app/clinic/page.tsx), [`app/clinic/visit/[id]/clinician-visit.tsx`](app/clinic/visit/[id]/clinician-visit.tsx) | Client Components: the clinic's list with **Admit**, **Join** and **End visit**; the clinician in the visit |
| [`app/call.tsx`](app/call.tsx) | The visit for both sides: `RoomProvider`, the two videos, mute, camera off, the chat and the reconnecting notice |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CLINICIAN_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/clinic, type the passcode and press **Sign in**. Press **New visit**; the list shows the patient's link.
5. Open the link in a private window (or another browser), as the patient. The page shows the camera and the round trip to purpleUMe; type a name and press **I am ready**.
6. In the clinic, the patient shows as waiting. Press **Admit**, then **Join**: both windows are in the visit. Press **End visit** to close it.

Use headphones or mute the speakers, or the windows will feed back. On your computer the visits are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `telehealth/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the visits can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **The visit and its link.** **New visit** posts to `/api/clinic/visits`. The server makes a visit with a random id and the room `visit-<id>`, and the clinic shows the link `/visit/<id>`. Nobody types or sees the room name.
2. **The pre-visit check.** The patient's page previews the camera with `getUserMedia`, then calls `listRegions()` and `measureRtt()` from `@purpleume/rtc/rtt` and shows the round trip in milliseconds, with a note when it is slow. Neither needs a token, and neither is billed.
3. **Checking in.** **I am ready** posts the name to `/api/visits/<id>/check-in`. The server makes the patient's identity, `patient-<uuid>`, and keeps it with the visit and the name in a signed, HTTP-only cookie. The first patient to check in owns the visit; the same patient may reload, anyone else with the link gets `409`.
4. **The waiting room.** The page asks `GET /api/visits/<id>/status` every three seconds, for an hour at most; then it stops and offers **Keep waiting**. Each request has a ten-second limit. The clinic page lists the visits the same way, with the wait time.
5. **The token only after Admit.** **Admit** sets the visit to `admitted`. `POST /api/visits/<id>/token` mints a token only when the cookie's patient owns the visit and the status is `admitted`; before that it answers `403`, after End visit `410`. The token names the room from the visit, the identity from the signed cookie, allows the camera, the microphone and messages, and is valid for ten minutes.
6. **The visit.** The patient's next poll says `admitted`, and the page mounts `RoomProvider` with `getToken` pointed at the token route, so a reconnect goes through the same check. **Join** in the clinic does the same with the clinician's route. Both publish the camera and the microphone with `useCamera` and `useMicrophone`; while a connection drops, the page shows a notice until it is back.
7. **The chat.** `useMessages('chat')` sends and lists short texts, such as the name of a medicine. Right after joining the message channel can still be opening, so a send that fails with `not_connected` is tried again a few times.
8. **End visit.** `POST /api/clinic/visits/<id>/end` marks the visit ended first, so that nobody gets a new token, then closes the room with `rooms.close`. Both pages get `disconnected` with the reason `room_closed` and say the visit has ended. If nobody was in the room, `not_found` from the close is not an error.

## Webhooks

The webhook is optional. To show when each visit's room started and finished as purpleUMe saw it, add a webhook endpoint in the dashboard with the URL `https://<your app>/api/webhooks/purpleume` and the events `room.started` and `room.finished`, and put its signing secret (`whsec_...`) in `PURPLEUME_WEBHOOK_SECRET`. The route reads the raw body, verifies the signature with `verifyWebhookRequest`, skips an event id it has seen, and writes the time to the visit of the room `visit-<id>`.

## Before you go live

- **Your sign-in.** Replace the clinician passcode with your clinicians' accounts, give each visit its clinician, and check in `admit`, `token` and `end` that the visit is theirs. Send each link only to the patient of the appointment, or have the patient sign in instead. Keep the rule that the server makes the room and the identity and decides when a token may be minted.
- **Appointments.** Visits here live 12 hours in memory or Redis. Keep appointments in your database (patient, clinician, time) and check them in the check-in and token routes.
- **Two patients at once.** Check-in reads and writes the visit in two steps. With Redis, two browsers checking in with the same link in the same moment could both pass; make it one step (a Lua script or a transaction) if links can be shared.
- **Records.** Keep the visit, the times from the webhook and any notes in your own system, under the rules that apply to health records where you work.
- **Moderation.** Between a clinician and their patient, project-wide moderation may not be what you want. Check the project's moderation setting before you go live.
- **Polling.** Every waiting patient and every open clinic page asks the server every three seconds. For many visits at once, Server-Sent Events (as in [telehealth-express](../telehealth-express)) or a push channel spare those requests.
- **Room size.** A visit is two people; a third, such as an interpreter or a relative, needs their own token for the same room. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret, the passcode or the webhook secret a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the visits need Redis: add Upstash under Storage in the project, and deploy again |
| `no such visit` | The link is incomplete or older than 12 hours. Create a new visit |
| `someone else has checked in for this visit` | Another browser checked in with this link first. Create a new visit |
| The patient waits, the clinic's list stays empty | The patient's page and the clinic run on different instances that each keep visits in memory: set the Upstash variables |
| `Allow the camera and microphone for this site` | Allow them for the site in the browser, then reload |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed`, a long wait, or a slow round trip in the check | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a made-up secret and a stand-in for the REST client: the clinician passcode and cookie, the patient's token refused before check-in and before Admit and minted after Admit with the room, identity, lifetime and grants, End visit closing the room and refusing tokens afterwards, `not_found` from the close, one patient per visit, forged and other visits' cookies, and the webhook's signature, repeats and times. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
