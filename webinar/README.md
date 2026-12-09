# Webinar with Q&A

A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=webinar&project-name=webinar&repository-name=webinar&env=PURPLEUME_API_SECRET,PRESENTER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20presenters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the questions on stage, the votes and the attendance, and asks for two values: your API key secret, and the passcode presenters join with.

| File | What it does |
| --- | --- |
| [`app/api/token/route.ts`](app/api/token/route.ts) | A token for the webinar room by role: presenters publish camera, microphone and screen; attendees `publish: false` with the `message` grant |
| [`app/webinar.tsx`](app/webinar.tsx) | Client component: joins with `Room.connect(token, { getToken, messages: true })`, Share slides (`publishScreen`), the question box and the presenters' queue |
| [`app/api/stage/route.ts`](app/api/stage/route.ts) | A presenter approves a question: kept on the server and sent to everyone with `rooms.sendMessage` on the topic `stage` |
| [`app/api/vote/route.ts`](app/api/vote/route.ts) | One upvote per identity; the new count goes to everyone on the topic `votes` |
| [`app/api/join/route.ts`](app/api/join/route.ts), [`lib/session.ts`](lib/session.ts) | Your name, and the presenter passcode when you present, in a signed cookie |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/attendance.ts`](lib/attendance.ts) | `participant.joined` and `participant.left`, verified on the raw body, into the attendance report |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a `PRESENTER_PASSCODE` of at least 12 characters, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, enter a name and the presenter passcode, and join: your camera goes live. Press **Share slides** and pick a tab or window.
5. In a private window (or another browser), join with a name and no passcode. You see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the stage, the votes and the attendance live in the memory of the server and are empty again when it restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webinar/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Roles in the token.** `/api/token` reads the session from the cookie and mints a token for the room `WEBINAR_ROOM`. Presenters get `sources: ['camera', 'microphone', 'screen']`; attendees get `publish: false`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-...`, `attendee-...`), so every page can tell who presents.
2. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page trusts `from.identity`, which purpleUMe fills in, and shows the asker's name from the token.
3. **Approve.** A presenter's **Approve** posts the question to `/api/stage`, which checks that the session is a presenter's, keeps the question, and sends it to the room with `rooms.sendMessage(room, { topic: 'stage', payload })`. Every page, the presenters' included, adds it to the list; other presenters drop it from their queue. **Dismiss** only removes it from that presenter's queue.
4. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics.
5. **Upvotes.** `/api/vote` counts one vote per identity (a key that is set once) and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage`.
6. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified on the raw body (`request.text()`), de-duplicated on the event id and kept. Presenters open **Attendance** to see who came and for how long.
7. **Simulcast.** Presenters' cameras are sent in several layers, and each attendee receives the one their connection can take, without any code here.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in `/api/join` (or replace it with your sign-in) before you set the session; the token route only trusts the session.
- **The presenter passcode.** It is shared by every presenter. Give each presenter an account in your sign-in instead, and keep the passcode long. Wrong passcodes are limited per address; behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Keep questions in your database if you need a record, or if presenters may reload.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Keep it in server code only. Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `wrong presenter passcode` | Check `PRESENTER_PASSCODE`; it must be at least 12 characters, or nobody can present |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token route (grants by role, no session, a forged cookie, the passcode and its limit), of approving and voting with a stand-in for the REST client (presenters only, sent once, one vote per identity, a room that is not open), and of the webhook and the attendance report (signature, a changed body, duplicates, visits added up). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
