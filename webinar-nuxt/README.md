# Webinar with Q&A in Nuxt

A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. An attendance report fills from purpleUMe's webhooks. Built with Nuxt: Nitro server routes sign the tokens and send the approved questions, and a client-only component joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc). The same webinar in Next.js is in [`webinar`](../webinar).

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=webinar-nuxt&project-name=webinar-nuxt&repository-name=webinar-nuxt&env=PURPLEUME_API_SECRET,PRESENTER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20presenters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the questions on stage, the votes and the attendance, and asks for two values: your API key secret, and the passcode presenters join with. Nitro detects Vercel and builds the server routes as functions.

| File | What it does |
| --- | --- |
| [`app/components/Webinar.client.vue`](app/components/Webinar.client.vue) | Browser only: `Room.connect(token, { getToken, messages: true })`, Share slides (`publishScreen`), the question box, the presenters' queue and the stage |
| [`server/lib/webinar.ts`](server/lib/webinar.ts) | What the routes decide, with no Nuxt in it: the role from the passcode, the token's grants by role, approving and voting |
| [`server/api/token.post.ts`](server/api/token.post.ts) | `POST /api/token`: a token for the webinar room by the role in the session; presenters publish camera, microphone and screen, attendees `publish: false` with the `message` grant |
| [`server/api/join.post.ts`](server/api/join.post.ts), [`server/lib/session.ts`](server/lib/session.ts) | Your name, and the presenter passcode when you present, into a signed HttpOnly cookie |
| [`server/api/stage.post.ts`](server/api/stage.post.ts), [`server/api/stage.get.ts`](server/api/stage.get.ts) | A presenter approves a question: kept on the server and sent to everyone with `rooms.sendMessage` on the topic `stage`; a late page reads the stage |
| [`server/api/vote.post.ts`](server/api/vote.post.ts) | One upvote per identity; the new count goes to everyone on the topic `votes` |
| [`server/api/webhooks/purpleume.post.ts`](server/api/webhooks/purpleume.post.ts), [`server/lib/attendance.ts`](server/lib/attendance.ts) | `participant.joined` and `participant.left`, verified on the raw body, into the attendance report (`GET /api/attendance`, presenters only) |
| [`server/lib/kv.ts`](server/lib/kv.ts), [`server/utils/webinar.ts`](server/utils/webinar.ts) | The store (memory on one server, Upstash Redis when its variables are set), the settings from private runtime config, and the handler every route shares |
| [`shared/roles.ts`](shared/roles.ts) | The roles, the identities and the question types, for the server and the page |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Nitro Node server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22.3 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar-nuxt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `PRESENTER_PASSCODE` of at least 12 characters, then start the dev server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, enter a name and the presenter passcode, and join: your camera goes live. Press **Share slides** and pick a tab or window.
5. In a private window (or another browser), join with a name and no passcode. You see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the stage, the votes and the attendance live in the memory of the server and are empty again when it restarts. `npm run build` writes the server to `.output/`; `npm start` runs it as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webinar-nuxt/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Private runtime config.** `nuxt.config.ts` declares the secrets at the top level of `runtimeConfig`, not under `public`, so only server code can read them. They are set from `NUXT_PURPLEUME_API_SECRET` and so on, or from `PURPLEUME_API_SECRET`, `PRESENTER_PASSCODE`, `WEBINAR_ROOM` and `PURPLEUME_WEBHOOK_SECRET` like the other examples.
2. **The session.** `POST /api/join` checks the passcode and sets a signed, HttpOnly cookie with the name and the role. Every other route reads the visitor from that cookie with `getCookie`, never from the request body.
3. **Roles in the token.** `POST /api/token` mints a token for the room `WEBINAR_ROOM`. Presenters get `sources: ['camera', 'microphone', 'screen']`; attendees get `publish: false`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-...`, `attendee-...`), so every page can tell who presents.
4. **Client only.** `Webinar.client.vue` has the `.client` suffix, so Nuxt renders it in the browser only and the server never imports `@purpleume/rtc`. The room is held in a `shallowRef` with `markRaw`, and a `version` counter tells the template when the room changed inside.
5. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page trusts `from.identity`, which purpleUMe fills in, and shows the asker's name from the token.
6. **Approve.** A presenter's **Approve** posts the question to `/api/stage`, which checks that the session is a presenter's, keeps the question once, and sends it to the room with `rooms.sendMessage(room, { topic: 'stage', payload })`. Every page, the presenters' included, adds it to the list; other presenters drop it from their queue. **Dismiss** only removes it from that presenter's queue.
7. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics. Questions are shown with `{{ }}`, which renders text, never HTML.
8. **Upvotes.** `/api/vote` counts one vote per identity (a key that is set once) and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage`.
9. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified on the raw bytes (`readRawBody(event, false)`), de-duplicated on the event id and kept. Presenters open **Attendance** to see who came and for how long.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in `server/lib/webinar.ts` `join` (or replace it with your sign-in, for example `nuxt-auth-utils`) before the session is set; the token route only trusts the session.
- **The presenter passcode.** It is shared by every presenter. Give each presenter an account in your sign-in instead, and keep the passcode long. Wrong passcodes are limited per address; the routes take the address with `getRequestIP(event, { xForwardedFor: true })`, which is right behind Vercel's and Render's proxies. Running the Node server directly on the internet, drop `xForwardedFor`.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Keep questions in your database if you need a record, or if presenters may reload.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Do not put it under `runtimeConfig.public` or in a `NUXT_PUBLIC_` variable: those reach the browser.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong presenter passcode` | Check `PRESENTER_PASSCODE`; it must be at least 12 characters, or nobody can present |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `window is not defined` during server rendering | The SDK was imported outside a `.client` component; import it only from `Webinar.client.vue` and what it uses |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the join and token logic (the passcode and its limit, a forged, changed or expired cookie, grants by role), of approving and voting with a stand-in for the REST client (presenters only, sent once, one vote per identity, a room that is not open), and of the webhook and the attendance report (signature, a changed body, duplicates, other rooms, visits added up). No request goes to purpleUMe. `npm run typecheck` runs `nuxt typecheck`.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
