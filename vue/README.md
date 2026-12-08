# A video call in Vue 3 with a composable

A Vue 3 app built with Vite: a join form, a call view with a tile per participant, and **Mute**, **Camera off** and **Leave**. Everything about the room lives in one composable, [`useRoom`](src/composables/useRoom.ts); the components read its refs and call its functions, and none of them imports the SDK. A small token function, outside Vue, signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=vue&project-name=vue&repository-name=vue&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the app into static files, `api/token.ts` runs as a function, and [`vercel.json`](vercel.json) sends `/call/<room>` to `index.html` so a reload stays in the call view.

| File | What it does |
| --- | --- |
| [`src/composables/useRoom.ts`](src/composables/useRoom.ts) | Connects with `@purpleume/rtc`, publishes the camera and microphone, turns room events into refs, and leaves when the view unmounts |
| [`src/components/ParticipantTile.vue`](src/components/ParticipantTile.vue) | One participant: attaches their tracks to a `<video>` and an `<audio>` from template refs |
| [`src/views/JoinView.vue`](src/views/JoinView.vue), [`src/views/CallView.vue`](src/views/CallView.vue) | The two routes of [`src/router.ts`](src/router.ts): `/` and `/call/:room` |
| [`api/token.ts`](api/token.ts) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same token function, and the app (Vite in development, `dist/` after a build) |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.18 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/vue
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run dev` starts `server/index.ts`, which runs Vite inside itself, so the app and `/api/token` share one origin with hot reload and no proxy. `npm run build` writes the app to `dist/`, and `npm start` serves it as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `vue/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Two routes.** The join form saves the name for this tab and opens `/call/<room>`. The call view takes the room from the route as a prop.
2. **The token.** `useRoom` posts the room and the name to `/api/token`. The function makes a new identity (`guest-<uuid>`) and signs a token for the room `vue-<room>` that allows the camera and the microphone and nothing else. The API key secret stays on the server.
3. **The composable.** `useRoom` calls `Room.connect(token, { getToken })`, publishes the camera and the microphone, and on every participant and track event rebuilds a list of tiles. The room is held in a `shallowRef` and the list is replaced, never pushed into, so Vue re-renders without wrapping the SDK's objects in deep proxies.
4. **Tiles.** `ParticipantTile` gets a tile as a prop and `watch`es its tracks together with its template refs: when a track or an element appears it calls `track.attach(element)`, and it detaches the old track when it changes. A camera someone publishes after joining shows up the same way.
5. **Reconnecting.** On `reconnecting` the status ref drives a banner. The function also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token, `getToken` sends the seat back and gets a token for the same identity, so nobody can ask for somebody else's.
6. **Leaving.** `useRoom` registers `onUnmounted`, so **Leave**, the back button and any other navigation away from the call view leave the room.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the app, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.ts`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Keep it in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the app.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| A reload of `/call/<room>` answers 404 on your own host | Send every path that is not a file and not `/api/` to `index.html`, as `vercel.json` and `server/index.ts` do |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the room and name checks, the identity and grants in the token, seats, the request limit) and of the composable's tile and error helpers. No request goes to purpleUMe. `npm run typecheck` runs `vue-tsc`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
