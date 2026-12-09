# Online clinic visits in Nuxt

The [online clinic visit](../telehealth) use case as a Nuxt application. A clinician signs in, creates a visit link and sends it to a patient. The patient opens it, checks the camera and the connection, and waits; the clinician sees who is waiting and for how long, presses **Admit**, and both are in a two-person video call with a short chat beside the video. **End visit** closes the room. The waiting room is the server's: a Nitro server route mints the patient's purpleUMe token only after the clinician has admitted that patient.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth-nuxt&project-name=telehealth-nuxt&repository-name=telehealth-nuxt&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20clinician%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database where Vercel's functions keep the visits, and asks for two values: your API key secret and the clinician passcode.

| File | What it does |
| --- | --- |
| [`server/lib/visits.ts`](server/lib/visits.ts) | What the routes decide: check-in (the first patient owns the visit), the status, the patient's token only after Admit, the clinician's token, Admit, and End visit with `rooms.close` |
| [`server/lib/session.ts`](server/lib/session.ts) | Visit ids (a random part and a MAC of it), the signed cookies and the passcode check |
| [`server/lib/store.ts`](server/lib/store.ts) | Visits in memory, or in Upstash Redis with Lua scripts so that two patients cannot own one visit |
| [`server/lib/tokens.ts`](server/lib/tokens.ts), [`server/lib/webhook.ts`](server/lib/webhook.ts) | The token of one side of a visit; the webhook that records when each room started and finished |
| [`server/api/`](server/api) | The routes: `clinic/session`, `clinic/visits`, `clinic/visits/[id]/{admit,end,token}`, `visits/[id]/{check-in,status,token}`, `webhooks/purpleume` |
| [`server/utils/telehealth.ts`](server/utils/telehealth.ts) | Shared by the routes: the private runtime config, the store, the cookies, the clinician check and the request limit |
| [`app/pages/visit/[id].vue`](app/pages/visit/[id].vue) | The patient: the check, the waiting room that asks for the status every three seconds, then the visit |
| [`app/pages/clinic/index.vue`](app/pages/clinic/index.vue), [`app/pages/clinic/visit/[id].vue`](app/pages/clinic/visit/[id].vue) | The clinic: visits, wait times, **Admit**, **Join**, **End visit**; the clinician in the visit |
| [`app/middleware/clinician.ts`](app/middleware/clinician.ts), [`app/pages/clinic/sign-in.vue`](app/pages/clinic/sign-in.vue) | The named route middleware that sends a signed-out browser to the sign-in page, and the passcode form |
| [`app/composables/useVisitCall.ts`](app/composables/useVisitCall.ts), [`app/components/VisitCall.client.vue`](app/components/VisitCall.client.vue) | Connects with `@purpleume/rtc`, publishes the camera and microphone, keeps the two tiles, the chat and the connection state in refs; rendered in the browser only |
| [`app/components/PreVisitCheck.client.vue`](app/components/PreVisitCheck.client.vue) | The camera preview and the round trip to purpleUMe with `listRegions` and `measureRtt` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Node.js server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-nuxt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CLINICIAN_PASSCODE`, then start the application. Without the Upstash values, visits are kept in memory.

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/clinic. It goes to the sign-in page: type the passcode, press **New visit** and copy the link.
5. Open the link in a private window (or another browser), as the patient. The page shows the camera and the round trip to purpleUMe; type a name and press **I am ready**. The clinic's list shows the patient waiting; press **Admit**, and both windows are in the visit. Press **End visit** to close it.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `telehealth-nuxt/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) (the Node.js server, run as user `node` on `$PORT`) and checks `GET /healthz`. One instance can keep the visits in memory; set the Upstash values to keep them across restarts and deploys.

## How it works

1. **Visit links.** A visit id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `visit-<random part>`. A made-up or changed id is refused before the store is asked. The store keeps each visit's status: `open`, `waiting`, `admitted` or `ended`.
2. **The clinic pages.** `/clinic` and `/clinic/visit/<id>` use the named route middleware `clinician`, which asks `GET /api/clinic/session` with `useRequestFetch` (so the cookie goes along during server rendering) and sends a signed-out browser to `/clinic/sign-in`. Route middleware runs only for page navigation, so every clinic route on the server checks the clinician's cookie again.
3. **The pre-visit check.** `PreVisitCheck.client.vue` previews the camera with `getUserMedia`, then calls `listRegions()` and `measureRtt(region.id)` from `@purpleume/rtc` and shows the round trip in milliseconds, with a note when it is slow.
4. **Checking in.** `POST /api/visits/<id>/check-in` makes the patient's identity and keeps it, with the visit and the name, in a signed, HTTP-only cookie. The first patient to check in owns the visit; the same patient may reload and check in again, anyone else gets `409`.
5. **The waiting room.** The patient's page asks `GET /api/visits/<id>/status` every three seconds. The clinic page reads the visits with `useFetch` and calls `refresh` every three seconds, with the wait time from `waitingSince`.
6. **The token only after Admit.** **Admit** sets the visit to `admitted`. `POST /api/visits/<id>/token` mints a token only when the cookie's patient owns the visit and the status is `admitted`; before that it answers `403`, after End visit `410`. The token names the room from the signed id and the identity from the signed cookie, allows the camera, the microphone and messages, and is valid for ten minutes.
7. **The visit.** `VisitCall.client.vue` is a client-only component, so the SDK loads in the browser alone. `useVisitCall` connects with `Room.connect(token, { getToken, messages: true })`: the SDK calls the same token route when it reconnects, and the route checks the visit again. The room lives in a `shallowRef`, so Vue never wraps the SDK's objects in proxies. The chat goes through `room.sendMessage` on the topic `chat`; right after joining, the message channel can still be opening, so the first send is retried on `not_connected`. Leaving the page disconnects in `onBeforeUnmount`.
8. **End visit.** `POST /api/clinic/visits/<id>/end` marks the visit ended, then closes the room with `rooms.close`. Both browsers get `disconnected` with the reason `room_closed`, and the patient's page says the visit has ended. If nobody was in the room, `not_found` from the close is not an error.

## Webhooks (optional)

The clinic's list shows when each visit's room started and finished, as purpleUMe saw it. Without the webhook the visits work the same; the list only lacks those times.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `room.started` and `room.finished`.
3. Add its signing secret (`whsec_...`) to the environment as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route reads the body with `readRawBody`, not `readBody`, because the signature covers the exact bytes. Deliveries can repeat; an event id is handled once.

## Before you go live

- **Your sign-in.** Replace the clinician passcode with your clinicians' accounts (for example with `nuxt-auth-utils`), and send visit links only to the patient of each appointment, or require the patient to sign in. Keep the rule that the server makes the room and the identity and decides when a token may be minted.
- **Appointments.** Visits here live 12 hours in memory or Redis. Keep appointments in your database (patient, clinician, time) and check them in the check-in and token routes, under the rules that apply to health records where you work.
- **Polling.** Every waiting patient and every open clinic page asks the server every three seconds. For many visits at once, Server-Sent Events or a push channel of your own spare those requests.
- **Moderation.** Between a clinician and their patient, project-wide moderation may not be what you want. Check the project's moderation setting before you go live.
- **Room size.** Each visit is one room with two people; the Free plan allows 10 per room. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **IP addresses.** The request limits count by the address from the platform's `X-Forwarded-For` on Vercel and Render. Behind your own proxy, make sure it sets that header and that clients cannot set it themselves.
- **The secrets.** They are in the private part of `runtimeConfig` in [`nuxt.config.ts`](nuxt.config.ts), which only server code can read. Do not put them under `public`, and do not give them a name that starts with `NUXT_PUBLIC_`: Nuxt sends those values to the browser.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database to the project` | On Vercel the visits need Redis: add Upstash under Storage in the project, and deploy again |
| `no such visit` | The link is incomplete, was made with another API key, or is older than 12 hours |
| `someone else has checked in for this visit` | Another browser checked in with this link first. Create a new visit |
| `this visit has ended` | The clinician pressed End visit. Create a new visit |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `too many requests, slow down` | One IP address sent more than 120 requests in a minute, or 10 sign-ins in ten minutes. Wait, or change the limits in [`server/utils/telehealth.ts`](server/utils/telehealth.ts) |
| `connection_failed`, a long wait, or a slow round trip in the check | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with Vitest and a made-up secret: the visit ids and the signed cookies, the memory store (one patient per visit, Admit only while waiting), the patient's token refused before Admit and after End visit and minted after Admit with the right room, identity, lifetime and grants, End visit closing the room with a stand-in for the REST API, the webhook's signature, repeats and times, the retried first chat line, and the routes over HTTP on a built copy of the application. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [reconnection](https://purpleume.com/docs/reconnection/).
