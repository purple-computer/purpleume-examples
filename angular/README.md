# A video call in Angular with a room service

An Angular app with standalone components: a join form, a call view with a tile per participant, and **Mute**, **Camera off** and **Leave**. One injectable [`RoomService`](src/app/room.service.ts) owns the purpleUMe room and turns its events into signals; the call component injects it and reads the signals, and a small directive attaches tracks to `<video>` and `<audio>` elements. A token function next to the app signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=angular&project-name=angular&repository-name=angular&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `ng build` writes the app to static files, `api/token.ts` runs as a function, and [`vercel.json`](vercel.json) names the output folder and sends `/call/<room>` to `index.html`.

| File | What it does |
| --- | --- |
| [`src/app/room.service.ts`](src/app/room.service.ts) | Connects with `@purpleume/rtc`, publishes the camera and microphone, keeps participants, mute state and connection state in signals, and leaves when it is destroyed |
| [`src/app/call.ts`](src/app/call.ts) | The call view: provides and injects `RoomService`, renders the grid with `@for`, binds the controls |
| [`src/app/attach-track.directive.ts`](src/app/attach-track.directive.ts) | `[appAttachTrack]`: attaches a track to its host element and detaches it when the track changes or the element goes |
| [`src/app/join.ts`](src/app/join.ts), [`src/app/app.routes.ts`](src/app/app.routes.ts) | The join form and the two routes, `/` and `/call/:room` |
| [`api/token.ts`](api/token.ts) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same token function, and the built app |
| [`proxy.conf.json`](proxy.conf.json) | In development, sends `/api` from `ng serve` to `server/index.ts` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/angular
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the token server and `ng serve` together:

   ```sh
   npm run dev
   ```

4. Open http://localhost:4200 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` writes the app to `dist/angular/browser`, and `npm start` serves it with the token route on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `angular/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Routes and inputs.** `provideRouter(routes, withComponentInputBinding())` hands the `:room` parameter to `CallComponent` as a signal input, and the `room` query parameter to the join form.
2. **One service per call.** `CallComponent` lists `RoomService` in its own `providers`, so every call view gets a new instance and Angular destroys it with the view. The service registers `DestroyRef.onDestroy` to leave the room, so **Leave**, the back button and any other navigation end the call.
3. **The token.** `RoomService.join` posts the room and the name to `/api/token` with `HttpClient`. The function makes a new identity (`guest-<uuid>`) and signs a token for the room `ng-<room>` that allows the camera and the microphone and nothing else. The API key secret stays on the server.
4. **Signals.** `Room.connect(token, { getToken })` joins the room. On every participant and track event the service sets `tiles` to a new array, so `@for` and `computed()` see the change. Signals refresh the template from SDK callbacks without zone.js, which this app does not load.
5. **Tracks.** The template puts `[appAttachTrack]="tile.camera"` on a `<video>`. The directive's `effect` calls `track.attach(element)` and registers a cleanup that detaches it, which runs when the input changes and when the element is destroyed.
6. **Browser only.** The call starts in `afterNextRender`, so if you add server rendering later, the SDK still runs only in the browser.
7. **Reconnecting.** On `reconnecting` the state signal shows a banner. The function also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token, `getToken` sends the seat back and gets a token for the same identity, so nobody can ask for somebody else's.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the app, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.ts`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Keep it in the server's environment. Angular's `environment.ts` files are compiled into the browser bundle and are not the place for it.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `token: HTTP 502`, and `http proxy error: /api/token` in the log | The token server is not running on port 3000. Start it with `npm run dev`, which runs both |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function with Vitest (the room and name checks, the identity and grants in the token, seats, the request limit), then `ng test` for the `appAttachTrack` directive. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
