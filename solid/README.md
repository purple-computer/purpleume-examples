# A video call in SolidJS with signals and a store

A SolidJS app built with Vite: a join form, a call screen with a tile per participant, a connection quality dot on each tile, and **Mute**, **Camera off**, **Share screen** and **Leave**. Room events from the Web SDK write into a Solid store by path, in [`createCall`](src/call.ts): when someone joins, one tile is added; when a microphone is muted, one label changes; when a connection gets worse, one dot changes colour. No component re-runs. A small token function, outside Solid, signs the connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=solid&project-name=solid&repository-name=solid&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the app into static files and `api/token.ts` runs as a function.

| File | What it does |
| --- | --- |
| [`src/call.ts`](src/call.ts) | `createCall`: connects with `@purpleume/rtc`, publishes the camera and microphone, keeps signals for the status and a store of participants keyed by identity |
| [`src/Tile.tsx`](src/Tile.tsx) | One participant: attaches their screen or camera and their microphone in effects that track only those tracks, and shows the quality dot |
| [`src/App.tsx`](src/App.tsx) | The join form and the call screen, with the toolbar and the grid |
| [`api/token.ts`](api/token.ts) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same token function, and the app (Vite in development, `dist/` after a build) |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.18 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/solid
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

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `solid/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The token.** `createCall` posts the room and the name to `/api/token`. The function makes a new identity (`guest-<uuid>`) and signs a token for the room `solid-<room>` that allows the camera, the microphone and a screen, and nothing else. The API key secret stays on the server.
2. **Signals and a store.** The status, the error and our own identity are signals. The participants are one store, `people`, keyed by identity. On every participant and track event, `bindRoom` calls `setPeople(identity, person)`, which merges into that entry: values that did not change keep their subscribers quiet. `connectionQuality` writes only `people[identity].quality`.
3. **Tiles.** `For` renders a `Tile` per entry. Each entry keeps its object while it is updated, so `For` keeps the tile and its `<video>`. Inside the tile, an effect follows `props.person.screen ?? props.person.camera` and calls `track.attach(video)` when it changes, and `detach` for the old track. Props are read as `props.person.x`, never destructured: destructuring reads a value once and the tile would stop following new tracks.
4. **The SDK's objects in the store.** A Solid store wraps plain objects and arrays in proxies, but keeps class instances as they are, so the SDK's `Track` objects are stored and passed to `attach` untouched.
5. **Reconnecting.** On `reconnecting` the status signal drives a banner. The token function also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token, `getToken` sends the seat back and gets a token for the same identity, so nobody can ask for somebody else's.
6. **Leaving.** The call screen registers `onCleanup` and listens for `pagehide`, so **Leave**, closing the tab and leaving the screen all leave the room.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the app, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.ts`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Screen sharing.** The token allows `screen`. If your users should not share their screens, take it out of `sources` and remove the button.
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
| A tile stays black after the other person turns on their camera | Check that the tile reads `props.person.camera` and not a destructured copy |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the room and name checks, the identity and grants in the token, seats, the request limit) and of the store: a stand-in room fires events, and the tests check that a quality change does not re-run an effect that reads only the camera, that a new track reaches the store, and that a late event for someone who left does not bring the tile back. No request goes to purpleUMe. `npm run typecheck` runs `tsc`.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
