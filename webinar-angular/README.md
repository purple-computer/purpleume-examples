# Webinar with Q&A, in Angular

A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. Presenters see who attended in a report built from webhooks. This is the [webinar](../webinar/) example written the Angular way: a typed reactive join form, lazy routes behind role guards, an injectable [`EventRoomService`](src/app/event-room.service.ts) that holds the room and the Q&A in signals, and [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc). The server functions in [`api/`](api/) use [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=webinar-angular&project-name=webinar-angular&repository-name=webinar-angular&env=PURPLEUME_API_SECRET,PRESENTER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20presenters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the questions on stage, the votes and the attendance, and asks for two values: your API key secret, and the passcode presenters join with. On Vercel, `ng build` writes the app to static files, the files in `api/` run as functions, and [`vercel.json`](vercel.json) names the output folder and sends `/stage`, `/watch` and `/report` to `index.html`.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `POST /api/token`: a token for the webinar room by the role in the session cookie. Presenters publish camera, microphone and screen; attendees get `publish: false` with the `message` grant |
| [`src/app/event-room.service.ts`](src/app/event-room.service.ts) | Connects with `Room.connect(token, { getToken, messages: true })`, keeps the presenters, the slides, the questions and the counts in signals, sends questions to the presenters only, Share slides (`publishScreen`), and leaves when it is destroyed |
| [`src/app/join.ts`](src/app/join.ts) | The join form: a typed `FormGroup` with validators, and the server's error message under it |
| [`src/app/app.routes.ts`](src/app/app.routes.ts), [`src/app/role.guard.ts`](src/app/role.guard.ts) | `/stage` (presenters), `/watch` (attendees) and `/report` (presenters), each loaded with `loadComponent` behind a `CanMatchFn` that asks `GET /api/session` for the role |
| [`src/app/stage-view.ts`](src/app/stage-view.ts), [`src/app/watch-view.ts`](src/app/watch-view.ts) | The presenter's page with Share slides and the approval queue; the attendee's page with the question box and Upvote |
| [`src/app/stage-panel.ts`](src/app/stage-panel.ts), [`src/app/question-list.ts`](src/app/question-list.ts) | The slides and presenters' cameras, and the approved questions by votes, shared by both pages |
| [`src/app/qa.ts`](src/app/qa.ts) | The Q&A as data: checking what arrives over the room, adding once, counts that only grow |
| [`api/stage.js`](api/stage.js), [`api/vote.js`](api/vote.js) | A presenter approves a question: kept on the server and sent to everyone with `rooms.sendMessage` on the topic `stage`; one upvote per identity, the count sent on the topic `votes` |
| [`api/join.js`](api/join.js), [`api/session.js`](api/session.js), [`api/_lib.js`](api/_lib.js) | Your name, and the presenter passcode when you present, in a signed HttpOnly cookie; the session for the guards |
| [`api/webhooks/purpleume.js`](api/webhooks/purpleume.js), [`api/_attendance.js`](api/_attendance.js), [`api/attendance.js`](api/attendance.js), [`src/app/report.ts`](src/app/report.ts) | `participant.joined` and `participant.left`, verified on the raw body, into the attendance report |
| [`api/_kv.js`](api/_kv.js) | The store: memory on one server, Upstash Redis when its variables are set |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same functions, and the built app |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar-angular
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `PRESENTER_PASSCODE` of at least 12 characters, then start the server and `ng serve` together:

   ```sh
   npm run dev
   ```

4. Open http://localhost:4200, enter a name and the presenter passcode, and join: you land on `/stage` and your camera goes live. Press **Share slides** and pick a tab or window.
5. In a private window (or another browser), join with a name and no passcode. You land on `/watch` and see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the stage, the votes and the attendance live in the memory of the server and are empty again when it restarts. `npm run build` writes the app to `dist/browser`, and `npm start` serves it with the functions on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webinar-angular/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. With one instance the memory store works; add Upstash to keep the stage across deploys.

## How it works

1. **Roles in the token.** `api/token.js` reads the session from the signed cookie, never from the request body, and mints a token for the room `WEBINAR_ROOM`. Presenters get `sources: ['camera', 'microphone', 'screen']`; attendees get `publish: false`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-...`, `attendee-...`), so every page can tell who presents.
2. **Guards pick the screen, grants decide.** Each route has a `CanMatchFn` that asks `GET /api/session` once per page load. Without a session it sends you to the join form; with the other role, to your own page. An attendee who reaches `/stage` some other way still holds a token that cannot publish, and `/api/stage` refuses their approvals.
3. **One service per page.** `StageViewComponent` and `WatchViewComponent` list `EventRoomService` in their `providers`, so the service is created with the page and destroyed with it; `DestroyRef.onDestroy` leaves the room. The shared stage and question components inject the same instance.
4. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page keys the question by `from.identity`, which purpleUMe fills in, and shows the asker's name from the token. Right after messages open a send can still be refused with `not_connected`, so the service tries again up to three times.
5. **Approve.** A presenter's **Approve** posts the question to `/api/stage`, which checks that the session is a presenter's, keeps the question, and sends it to the room with `rooms.sendMessage(room, { topic: 'stage', payload })`. Every page adds it to the list; other presenters drop it from their queue. **Dismiss** only removes it from that presenter's queue.
6. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics.
7. **Upvotes.** `/api/vote` counts one vote per identity (a key that is set once) and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage`.
8. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified on the raw body (`request.text()`), de-duplicated on the event id and kept. Presenters open **Attendance report** (`/report`) to see who came and for how long.
9. **Text stays text.** Questions and names are shown with Angular's interpolation, which escapes them, so nothing sent from another browser runs as HTML.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in `api/join.js` (or replace it with your sign-in) before you set the session; the token route only trusts the session.
- **One tab per person.** The identity comes from the session, so a second tab of the same browser joins as the same participant and the first tab is disconnected.
- **The presenter passcode.** It is shared by every presenter. Give each presenter an account in your sign-in instead, and keep the passcode long. Wrong passcodes are limited per address in the store.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Keep questions in your database if you need a record, or if presenters may reload.
- **IP addresses.** `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Keep it in the server's environment. Angular's `environment.ts` files are compiled into the browser bundle and are not the place for it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `HTTP 502`, and `http proxy error: /api/...` in the log | The server is not running on port 3000. Start it with `npm run dev`, which runs both |
| `wrong presenter passcode` | Check `PRESENTER_PASSCODE`; it must be at least 12 characters, or nobody can present |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `/stage` or `/watch` sends you back to the join form | The session cookie is missing or expired (12 hours); join again |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions with Vitest (the passcode and its limit, the session for the guards, grants by role, no session or a forged cookie, approving and voting with a stand-in for the REST client, the webhook on the raw body, duplicates and the attendance report) and of the Q&A data (malformed messages, questions keyed by the sender, counts that only grow), then `ng test` for the role guard and the `appAttachTrack` directive. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
