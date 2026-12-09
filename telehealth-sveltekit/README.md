# Online clinic visits in SvelteKit

The [online clinic visit](../telehealth) use case as a SvelteKit application. A clinician signs in, creates a visit link and sends it to a patient. The patient opens it, checks the camera and the connection, and waits; the clinician sees who is waiting and for how long, presses **Admit**, and both are in a two-person video call with a short chat beside the video. **End visit** closes the room. The waiting room is the server's: a `+server.ts` route mints the patient's purpleUMe token only after the clinician has admitted that patient.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth-sveltekit&project-name=telehealth-sveltekit&repository-name=telehealth-sveltekit&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20clinician%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database where Vercel's functions keep the visits, and asks for two values: your API key secret and the clinician passcode. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/lib/server/visits.ts`](src/lib/server/visits.ts) | What the routes decide: check-in (the first patient owns the visit), the status, the patient's token only after Admit, the clinician's token, Admit, and End visit with `rooms.close` |
| [`src/lib/server/session.ts`](src/lib/server/session.ts) | Visit ids (a random part and a MAC of it), the signed cookies and the passcode check |
| [`src/lib/server/store.ts`](src/lib/server/store.ts) | Visits in memory, or in Upstash Redis with Lua scripts so that two patients cannot own one visit |
| [`src/lib/server/tokens.ts`](src/lib/server/tokens.ts), [`webhook.ts`](src/lib/server/webhook.ts) | The token of one side of a visit; the webhook that records when each room started and finished |
| [`src/lib/server/telehealth.ts`](src/lib/server/telehealth.ts), [`src/hooks.server.ts`](src/hooks.server.ts) | The settings, the store, the cookies, the clinician check and the request limit; the hook puts the clinician and the patient of the cookies in `event.locals` |
| [`src/routes/clinic/sign-in/`](src/routes/clinic/sign-in/) | The passcode form, as a form action |
| [`src/routes/clinic/(desk)/`](src/routes/clinic/(desk)/) | A layout load that sends a signed-out browser to the sign-in page; `/clinic` with the visits, wait times and the form actions **New visit**, **Admit**, **End visit**; `/clinic/visit/<id>` for the clinician in the visit |
| [`src/routes/visit/[id]/+page.svelte`](src/routes/visit/[id]/+page.svelte) | The patient: the check, the waiting room that asks for the status every three seconds, then the visit |
| [`src/routes/api/`](src/routes/api/) | The JSON routes: `visits/[id]/{check-in,status,token}`, `clinic/visits/[id]/token`, `webhooks/purpleume` |
| [`src/lib/visit-call.svelte.ts`](src/lib/visit-call.svelte.ts), [`src/lib/components/VisitCall.svelte`](src/lib/components/VisitCall.svelte) | Connects with `@purpleume/rtc`, publishes the camera and microphone, keeps the two tiles, the chat and the connection state in runes |
| [`src/lib/components/PreVisitCheck.svelte`](src/lib/components/PreVisitCheck.svelte) | The camera preview and the round trip to purpleUMe with `listRegions` and `measureRtt` |
| [`src/env.ts`](src/env.ts) | Declares the private variables, read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CLINICIAN_PASSCODE`, then start the app. Without the Upstash values, visits are kept in memory.

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173/clinic. It goes to the sign-in page: type the passcode, press **New visit** and copy the link.
5. Open the link in a private window (or another browser), as the patient. The page shows the camera and the round trip to purpleUMe; type a name and press **I am ready**. The clinic's list shows the patient waiting; press **Admit**, and both windows are in the visit. Press **End visit** to close it.

Use headphones or mute the speakers, or the windows will feed back.

`npm run build` writes the Node.js server to `build/`. To run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`: `adapter-node` assumes `https://` and otherwise refuses the sign-in form as a cross-site submission.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `telehealth-sveltekit/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) (the `adapter-node` server, run as user `node` on `$PORT`) and checks `GET /healthz`. One instance can keep the visits in memory; set the Upstash values to keep them across restarts and deploys.

## How it works

1. **Visit links.** A visit id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `visit-<random part>`. A made-up or changed id is refused before the store is asked. The store keeps each visit's status: `open`, `waiting`, `admitted` or `ended`.
2. **The clinic pages.** `hooks.server.ts` reads the signed cookies on every request and puts the clinician and the patient in `event.locals`. The pages under `src/routes/clinic/(desk)` share a layout whose `load` sends a signed-out browser to `/clinic/sign-in`. A layout load guards page loads only, so every form action and the clinician's token route call `requireClinician` again.
3. **The pre-visit check.** `PreVisitCheck.svelte` previews the camera with `getUserMedia` in `onMount`, then calls `listRegions()` and `measureRtt(region.id)` from `@purpleume/rtc` and shows the round trip in milliseconds, with a note when it is slow.
4. **Checking in.** `POST /api/visits/<id>/check-in` makes the patient's identity and keeps it, with the visit and the name, in a signed, HTTP-only cookie. The first patient to check in owns the visit; the same patient may reload and check in again, anyone else gets `409`.
5. **The waiting room.** The patient's page asks `GET /api/visits/<id>/status` every three seconds. The clinic page is loaded on the server and calls `invalidateAll()` every three seconds, which runs its `load` again; the wait time comes from `waitingSince`.
6. **The token only after Admit.** **Admit** is a form action that sets the visit to `admitted` and redirects the clinician to the visit. `POST /api/visits/<id>/token` mints a token only when the cookie's patient owns the visit and the status is `admitted`; before that it answers `403`, after End visit `410`. The token names the room from the signed id and the identity from the signed cookie, allows the camera, the microphone and messages, and is valid for ten minutes.
7. **The visit.** `VisitCall.svelte` creates a `VisitCall` in `onMount`, which runs in the browser only, and leaves in its cleanup. It connects with `Room.connect(token, { getToken, messages: true })`: the SDK calls the same token route when it reconnects, and the route checks the visit again. Tiles are `$state.raw`, so Svelte never wraps the SDK's objects in proxies. The chat goes through `room.sendMessage` on the topic `chat`; right after joining, the message channel can still be opening, so the first send is retried on `not_connected`.
8. **End visit.** The form action marks the visit ended, then closes the room with `rooms.close`. Both browsers get `disconnected` with the reason `room_closed`, and the patient's page says the visit has ended. If nobody was in the room, `not_found` from the close is not an error.

## Webhooks (optional)

The clinic's list shows when each visit's room started and finished, as purpleUMe saw it. Without the webhook the visits work the same; the list only lacks those times.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `room.started` and `room.finished`.
3. Add its signing secret (`whsec_...`) to the environment as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route reads the body with `request.arrayBuffer()`, not `request.json()`, because the signature covers the exact bytes. Deliveries can repeat; an event id is handled once. purpleUMe sends `Content-Type: application/json`. A test request with a form type (`curl --data` without `-H 'content-type: application/json'` sends one) is refused with `403` by SvelteKit's cross-site check before the route runs.

## Before you go live

- **Your sign-in.** Replace the clinician passcode with your clinicians' accounts, and send visit links only to the patient of each appointment, or require the patient to sign in. Keep the rule that the server makes the room and the identity and decides when a token may be minted.
- **Appointments.** Visits here live 12 hours in memory or Redis. Keep appointments in your database (patient, clinician, time) and check them in the check-in and token routes, under the rules that apply to health records where you work.
- **Polling.** Every waiting patient and every open clinic page asks the server every three seconds. For many visits at once, Server-Sent Events or a push channel of your own spare those requests.
- **Moderation.** Between a clinician and their patient, project-wide moderation may not be what you want. Check the project's moderation setting before you go live.
- **Room size.** Each visit is one room with two people; the Free plan allows 10 per room. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** The request limits count by `getClientAddress()`. Vercel fills it in; with `adapter-node` behind a proxy, set `ADDRESS_HEADER` and `XFF_DEPTH` as [`render.yaml`](render.yaml) does, and make sure clients cannot set that header themselves.
- **The secrets.** Keep the variables in [`src/env.ts`](src/env.ts) private. Do not mark them `public`, and do not use `$app/env/public` for them.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database to the project` | On Vercel the visits need Redis: add Upstash under Storage in the project, and deploy again |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| `no such visit` | The link is incomplete, was made with another API key, or is older than 12 hours |
| `someone else has checked in for this visit` | Another browser checked in with this link first. Create a new visit |
| `this visit has ended` | The clinician pressed End visit. Create a new visit |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `too many requests, slow down` | One IP address sent more than 120 requests in a minute, or 10 sign-ins in ten minutes. Wait, or change the limits in [`src/hooks.server.ts`](src/hooks.server.ts) and the sign-in action |
| `connection_failed`, a long wait, or a slow round trip in the check | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with Vitest and a made-up secret: the visit ids and the signed cookies, the memory store (one patient per visit, Admit only while waiting), the patient's token refused before Admit and after End visit and minted after Admit with the right room, identity, lifetime and grants, End visit closing the room with a stand-in for the REST API, the webhook's signature, repeats and times, the retried first chat line, and the hook, form actions and `+server.ts` routes called as SvelteKit calls them, with a cookie jar per browser. No request goes to purpleUMe. `npm run typecheck` runs `svelte-check`.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [reconnection](https://purpleume.com/docs/reconnection/).
