# Online clinic visits in Angular

The [online clinic visit](../telehealth) use case as an Angular app with standalone components, signals and functional route guards. A clinician signs in, creates a visit link and sends it to a patient. The patient opens it, checks the camera and the connection, and waits; the clinician sees who is waiting and for how long, presses **Admit**, and both are in a two-person video call. **End visit** closes the room. The waiting room is the server's: it mints the patient's purpleUMe token only after the clinician has admitted that patient. One injectable [`CallService`](src/app/call.service.ts) owns the room and turns its events into signals.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth-angular&project-name=telehealth-angular&repository-name=telehealth-angular&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE,UPSTASH_REDIS_REST_URL,UPSTASH_REDIS_REST_TOKEN&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20a%20clinician%20passcode%20of%2012%20or%20more%20characters%2C%20and%20the%20REST%20URL%20and%20token%20of%20an%20Upstash%20Redis%20database&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for four values: your API key secret, the clinician passcode, and the REST URL and token of an [Upstash Redis](https://console.upstash.com/) database, where Vercel's functions keep the visits. On Vercel, `ng build` writes the app to static files, the files in `api/` run as functions, and [`vercel.json`](vercel.json) names the output folder and sends every page path to `index.html`. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`api/visits/[id]/token.js`](api/visits/[id]/token.js) | `POST`: the patient's token, only when the cookie's patient owns this visit and the clinician has admitted them |
| [`api/visits/[id]/check-in.js`](api/visits/[id]/check-in.js), [`api/visits/[id]/status.js`](api/visits/[id]/status.js) | The patient arrives (the server makes the identity and keeps it in a signed cookie), then asks for the visit's status while waiting |
| [`api/clinic/visits.js`](api/clinic/visits.js) | `GET` the visits with who is waiting, `POST` a new visit link; clinicians only |
| [`api/clinic/visits/[id]/admit.js`](api/clinic/visits/[id]/admit.js), [`end.js`](api/clinic/visits/[id]/end.js), [`token.js`](api/clinic/visits/[id]/token.js) | Admit the waiting patient; End visit (closes the room with the REST API); the clinician's token |
| [`api/clinic/sign-in.js`](api/clinic/sign-in.js), [`sign-out.js`](api/clinic/sign-out.js), [`me.js`](api/clinic/me.js) | The clinician passcode and cookie, and the check the route guard asks |
| [`api/_store.js`](api/_store.js) | Visits in memory, or in Upstash Redis with Lua scripts so that two patients cannot own one visit |
| [`api/_lib.js`](api/_lib.js) | Visit ids (a random part and a MAC of it), the signed cookies, the passcode check, the token signer and the REST client |
| [`src/app/call.service.ts`](src/app/call.service.ts), [`src/app/call-view.ts`](src/app/call-view.ts) | Connects with `@purpleume/rtc`, publishes the camera and microphone, keeps the two tiles and the connection state in signals; the call's videos and controls |
| [`src/app/patient.ts`](src/app/patient.ts) | `/visit/:id`: the pre-visit check, the waiting room that polls with an RxJS `timer`, then the call |
| [`src/app/clinic.ts`](src/app/clinic.ts), [`src/app/clinician-visit.ts`](src/app/clinician-visit.ts) | `/clinic`: visits, wait times, **Admit**, **Join**, **End visit**; `/clinic/visit/:id`: the clinician in the call |
| [`src/app/clinician.guard.ts`](src/app/clinician.guard.ts), [`src/app/app.routes.ts`](src/app/app.routes.ts) | The `CanActivateFn` that sends a signed-out browser to the sign-in page, and the lazily loaded routes |
| [`src/app/attach-track.directive.ts`](src/app/attach-track.directive.ts) | `[appAttachTrack]`: attaches a track to its `<video>` or `<audio>` and detaches it when the track changes or the element goes |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same functions, and the built app |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-angular
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CLINICIAN_PASSCODE`, then start the functions and `ng serve` together. Without the Upstash values, visits are kept in memory.

   ```sh
   npm run dev
   ```

4. Open http://localhost:4200. It goes to the clinic's sign-in: type the passcode, press **New visit** and copy the link.
5. Open the link in a private window (or another browser), as the patient. The page shows the camera and the round trip to purpleUMe; type a name and press **I am ready**. The clinic's list shows the patient waiting; press **Admit**, and both windows are in the call. Press **End visit** to close it.

Use headphones or mute the speakers, or the windows will feed back. `npm run build` writes the app to `dist/app/browser`, and `npm start` serves it with the functions on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `telehealth-angular/render.yaml`. Render asks for the values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. One instance can keep the visits in memory; set the Upstash values to keep them across restarts and deploys.

## How it works

1. **Visit links.** A visit id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `visit-<random part>`. A made-up or changed id is refused before the store is asked. The store keeps each visit's status: `open`, `waiting`, `admitted` or `ended`.
2. **Two sides, lazily loaded.** `/clinic`, `/clinic/visit/:id` and `/visit/:id` are loaded with `loadComponent`. The clinic routes have `canActivate: [clinicianGuard]`, a `CanActivateFn` that asks `GET /api/clinic/me` and sends a signed-out browser to `/clinic/sign-in`. The guard decides what the page shows; every clinic function checks the clinician's cookie again.
3. **The pre-visit check.** The patient's page previews the camera with `getUserMedia`, then calls `listRegions()` and `measureRtt(region.id)` from `@purpleume/rtc` and shows the round trip in milliseconds, with a note when it is slow.
4. **Checking in.** `POST /api/visits/<id>/check-in` makes the patient's identity and keeps it, with the visit and the name, in a signed, HTTP-only cookie. The first patient to check in owns the visit; the same patient may reload and check in again, anyone else gets `409`.
5. **The waiting room.** The patient's page asks `GET /api/visits/<id>/status` every three seconds with `timer(0, 3000)`, `switchMap` and `takeWhile`, and stops with `takeUntilDestroyed`. The clinic page lists the visits the same way, with the wait time from `waitingSince`.
6. **The token only after Admit.** **Admit** sets the visit to `admitted`. `POST /api/visits/<id>/token` mints a token only when the cookie's patient owns the visit and the status is `admitted`; before that it answers `403`, after End visit `410`. A patient who edits the page or calls the function early gets no token. The token names the room from the signed id and the identity from the signed cookie, allows the camera and the microphone only, and is valid for ten minutes.
7. **One service per call.** The patient's and the clinician's visit components list `CallService` in their `providers`. `CallService.join` connects with `Room.connect(token, { getToken })`, so the SDK fetches a fresh token from the same function when it reconnects, and publishes the camera and microphone. Events set signals, and `DestroyRef.onDestroy` leaves the room when the view goes.
8. **End visit.** `POST /api/clinic/visits/<id>/end` marks the visit ended, then closes the room with `rooms.close`. Both browsers get `disconnected` with the reason `room_closed`, and the patient's page says the visit has ended. If nobody was in the room, `not_found` from the close is not an error.

## Before you go live

- **Your sign-in.** Replace the clinician passcode with your clinicians' accounts, and send visit links only to the patient of each appointment, or require the patient to sign in. Keep the rule that the server makes the room and the identity and decides when a token may be minted.
- **Appointments.** Visits here live 12 hours in memory or Redis. Keep appointments in your database (patient, clinician, time) and check them in the check-in and token functions.
- **Visit times.** If you need the actual start and end of each visit, add the `room.started` and `room.finished` webhooks; this example keeps only the admit and end times it sets itself.
- **Polling.** Every waiting patient and every open clinic page asks the server every three seconds. For many visits at once, Server-Sent Events or a push channel of your own spare those requests.
- **Room size.** Each visit is one room with two people; the Free plan allows 10 per room. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Keep the API key secret, the passcode and the Upstash token in the server's environment. Angular's `environment.ts` files are compiled into the browser bundle and are not the place for them.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN` | On Vercel, add the REST URL and token of an Upstash Redis database |
| The patient waits, the clinic's list stays empty (on Vercel) | The functions kept visits in memory on different instances; set the Upstash values |
| `The server answered 502` or `500`, and `http proxy error` in the log | The functions are not running on port 3000. Start them with `npm run dev`, which runs both |
| `no such visit` | The link is incomplete, was made with another API key, or is older than 12 hours |
| `someone else has checked in for this visit` | Another browser checked in with this link first. Create a new visit |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed`, a long wait, or a slow round trip in the check | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions with Vitest (the clinician passcode and cookie, the patient's token refused before Admit and after End visit and minted after Admit with the right room, identity, lifetime and grants, one patient per visit, forged ids and cookies, End visit closing the room) and of the memory store, then `ng test` for the `appAttachTrack` directive. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [reconnection](https://purpleume.com/docs/reconnection/).
