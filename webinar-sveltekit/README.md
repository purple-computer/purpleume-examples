# Webinar with Q&A in SvelteKit

A few presenters share their cameras and slides while the audience watches and listens. Attendees send questions to the presenters only; a presenter approves one, and it appears on everyone's screen, where attendees can upvote it. An attendance report fills from purpleUMe's webhooks. Built with SvelteKit: a form action puts the role in a signed cookie, `+server.ts` routes sign the tokens and send the approved questions, and a class in a `.svelte.ts` file, created in `onMount`, joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc). The same webinar in Next.js is in [`webinar`](../webinar), and in Nuxt in [`webinar-nuxt`](../webinar-nuxt).

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour webinars a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every attendee is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=webinar-sveltekit&project-name=webinar-sveltekit&repository-name=webinar-sveltekit&env=PURPLEUME_API_SECRET,PRESENTER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20presenters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the questions on stage, the votes and the attendance, and asks for two values: your API key secret, and the passcode presenters join with. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/lib/webinar.svelte.ts`](src/lib/webinar.svelte.ts), [`src/lib/components/Webinar.svelte`](src/lib/components/Webinar.svelte) | `Room.connect(token, { getToken, messages: true })`, Share slides (`publishScreen`), the question box, the presenters' queue and the stage, in runes |
| [`src/routes/+page.server.ts`](src/routes/+page.server.ts), [`src/lib/server/session.ts`](src/lib/server/session.ts) | The join form action: your name, and the presenter passcode when you present, into a signed HttpOnly cookie; the load reads it back |
| [`src/lib/server/webinar.ts`](src/lib/server/webinar.ts) | What the routes decide, with no SvelteKit in it: the role from the passcode, the token's grants by role, approving and voting |
| [`src/routes/api/token/+server.ts`](src/routes/api/token/+server.ts) | `POST /api/token`: a token for the webinar room by the role in the session; presenters publish camera, microphone and screen, attendees `publish: false` with the `message` grant |
| [`src/routes/api/stage/+server.ts`](src/routes/api/stage/+server.ts) | A presenter approves a question: kept on the server and sent to everyone with `rooms.sendMessage` on the topic `stage`; a late page reads the stage |
| [`src/routes/api/vote/+server.ts`](src/routes/api/vote/+server.ts) | One upvote per identity; the new count goes to everyone on the topic `votes` |
| [`src/routes/api/webhooks/purpleume/+server.ts`](src/routes/api/webhooks/purpleume/+server.ts), [`src/lib/server/attendance.ts`](src/lib/server/attendance.ts) | `participant.joined` and `participant.left`, verified on the raw body, into the attendance report (`GET /api/attendance`, presenters only) |
| [`src/lib/server/kv.ts`](src/lib/server/kv.ts), [`src/lib/server/context.ts`](src/lib/server/context.ts), [`src/hooks.server.ts`](src/hooks.server.ts) | The store (memory on one server, Upstash Redis when its variables are set), the settings, the cookie, and the answer every route shares; the hook puts the session in `event.locals` |
| [`src/lib/roles.ts`](src/lib/roles.ts) | The roles, the identities and the question types, for the server and the page |
| [`src/env.ts`](src/env.ts) | Declares the private variables, read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/webinar-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `PRESENTER_PASSCODE` of at least 12 characters, then start the dev server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173, enter a name and the presenter passcode, and join: your camera goes live. Press **Share slides** and pick a tab or window.
5. In a private window (or another browser), join with a name and no passcode. You see the presenter and the slides. Type a question and press **Ask**: it shows under **Waiting for approval** on the presenter's page only. Press **Approve** there, and the question appears for everyone, with an **Upvote** button for attendees.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the stage, the votes and the attendance live in the memory of the server and are empty again when it restarts. The session cookie lasts 12 hours, so a reload goes straight back into the webinar; after **Leave**, **Join again** clears it.

`npm run build` writes the Node.js server to `build/`. To run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`: `adapter-node` assumes `https://` and otherwise refuses the join form as a cross-site submission.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `webinar-sveltekit/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) (the `adapter-node` server, run as user `node` on `$PORT`) and checks `GET /healthz`.

## How it works

1. **Private variables.** [`src/env.ts`](src/env.ts) declares `PURPLEUME_API_SECRET`, `PRESENTER_PASSCODE`, `WEBINAR_ROOM` and `PURPLEUME_WEBHOOK_SECRET`; the server reads them from `$app/env/private`, which SvelteKit refuses to bundle into code that runs in the browser.
2. **The session.** The `join` form action checks the passcode and sets a signed, HttpOnly cookie with the name and the role, then redirects back to the page, whose load reads the role and name from the cookie. [`src/hooks.server.ts`](src/hooks.server.ts) puts the session in `event.locals` for every request; every route reads the visitor from there, never from the request body. The form works without JavaScript and is enhanced with `use:enhance`.
3. **Roles in the token.** `POST /api/token` mints a token for the room `WEBINAR_ROOM`. Presenters get `sources: ['camera', 'microphone', 'screen']`; attendees get `publish: false`, so the room only carries the presenters' tracks. Both get the `message` grant. The identity starts with the role (`presenter-...`, `attendee-...`), so every page can tell who presents.
4. **Browser only.** The webinar is created in `onMount`, which runs only in the browser, so server rendering never runs the SDK. The SDK's objects are read after each room event into `$state.raw` fields, so Svelte never wraps them in deep proxies, and `{@attach track(...)}` gets the tracks as they are.
5. **Questions go to the presenters only.** The question box calls `room.sendMessage(question, { topic: 'question', to: [presenter identities] })`. Other attendees never receive unapproved questions. The presenter's page trusts `from.identity`, which purpleUMe fills in, and shows the asker's name from the token.
6. **Approve.** A presenter's **Approve** posts the question to `/api/stage`, which checks that the session is a presenter's, keeps the question once, and sends it to the room with `rooms.sendMessage(room, { topic: 'stage', payload })`. Every page, the presenters' included, adds it to the list; other presenters drop it from their queue. **Dismiss** only removes it from that presenter's queue.
7. **Server messages only.** A message sent through the REST API arrives without `from`. Pages accept `stage` and `votes` only without `from`, so an attendee cannot put a question on stage by sending one of those topics. Svelte renders `{q.text}` as text, never HTML.
8. **Upvotes.** `/api/vote` counts one vote per identity (a key that is set once) and sends the new count on the topic `votes`. A page that joins late reads the stage and the counts from `GET /api/stage`.
9. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for the webinar room are verified on the raw bytes (`request.arrayBuffer()`), de-duplicated on the event id and kept. Presenters open **Attendance** to see who came and for how long.

## Webhooks

The attendance report is optional; the webinar works without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

purpleUMe sends `Content-Type: application/json`. A test request with a form type (`curl --data` without `-H 'content-type: application/json'` sends one) is refused with `403` by SvelteKit's cross-site check before the route runs.

## Before you go live

- **Room size.** Every attendee is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Choose the plan for the audience you expect; the next person is refused with `limit_exceeded`.
- **Registration.** Here anyone with the address can attend. For registered attendees, check your registration list in the `join` action (or replace it with your sign-in) before the session is set; the token route only trusts the session.
- **The presenter passcode.** It is shared by every presenter. Give each presenter an account in your sign-in instead, and keep the passcode long. Wrong passcodes are limited per address, counted by `getClientAddress()`. Vercel fills it in; with `adapter-node` behind a proxy, set `ADDRESS_HEADER` and `XFF_DEPTH` as [`render.yaml`](render.yaml) does, and make sure clients cannot set that header themselves.
- **Questions are not stored until approved.** A question waiting for approval lives in the presenters' pages. Keep questions in your database if you need a record, or if presenters may reload.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Keep the variables in [`src/env.ts`](src/env.ts) private. Do not mark them `public`, and do not use `$app/env/public` for them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong presenter passcode` | Check `PRESENTER_PASSCODE`; it must be at least 12 characters, or nobody can present |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| `No presenter is in the room yet.` | Questions go to presenters only; wait for one to join |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with Vitest: the join and token logic (the passcode and its limit, a forged, changed or expired cookie, grants by role), approving and voting with a stand-in for the REST client (presenters only, sent once, one vote per identity, a room that is not open), the webhook and the attendance report (signature, a changed body, duplicates, other rooms, visits added up), and the hook, the join and leave actions and the `+server.ts` routes called as SvelteKit calls them, with a cookie jar per browser. No request goes to purpleUMe. `npm run typecheck` runs `svelte-check`.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
