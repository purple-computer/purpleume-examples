# A video call in plain TypeScript with Vite

A video call page written in TypeScript and plain DOM code, with no UI framework. Vite bundles the page; one small Node server hands out connection tokens and, in development, runs Vite inside itself. Two or more people open the page, type the same room name and see each other. The buttons mute, turn the camera off, share the screen, switch devices and leave.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=vite-vanilla-ts&project-name=vite-vanilla-ts&repository-name=vite-vanilla-ts&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page into static files and `api/token.ts` runs as a function.

| File | What it does |
| --- | --- |
| [`index.html`](index.html) | The join form, the controls and an empty grid |
| [`src/main.ts`](src/main.ts) | Joins the room with `@purpleume/rtc`, publishes the camera and microphone, and wires every button and room event with `addEventListener` and `room.on` |
| [`src/tiles.ts`](src/tiles.ts) | A `Map` from participant to tile, so each event touches one tile |
| [`src/errors.ts`](src/errors.ts) | Narrows a caught `PurpleumeError` by its `code` into a message |
| [`api/token.ts`](api/token.ts) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same token function, and the page (Vite in development, `dist/` after a build) |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built page, and the Render Blueprint |

## Run it

You need Node.js 22.18 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/vite-vanilla-ts
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` writes the page to `dist/`, and `npm start` serves it with the same token route, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `vite-vanilla-ts/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One origin.** The page calls the relative path `/api/token`. On your computer `server/index.ts` answers it and hands every other request to Vite in middleware mode; on Vercel the function answers it; on Render the server answers it and serves `dist/`. The same build works on each.
2. **The token.** On **Join**, `main.ts` posts the room and the name. The function makes a new identity (`guest-<uuid>`) and signs a token for the room `ts-<room>` that allows the camera, the microphone and a screen share, and no messages. The API key secret stays on the server; Vite only puts variables that start with `VITE_` into the page.
3. **The call.** `Room.connect(token, { getToken })` joins the room; the room starts when the first person joins and ends when the last one leaves. Each `trackSubscribed` puts a video in that person's tile, a screen share gets a tile of its own, and `participantLeft` removes all of the person's tiles from the `Map`.
4. **Reconnecting.** The function also returns a "seat": the identity with an HMAC of it and the room. When the SDK needs a new token to reconnect, `getToken` sends the seat back and gets a token for the same identity. Without a valid seat, nobody can ask for somebody else's identity.
5. **Buttons follow the SDK.** The labels of **Mute**, **Camera off** and **Share screen** are read from the publications (`getPublication(...).muted`) after every change and on `trackMuted` and `trackUnpublished`, so stopping a share from the browser's own bar updates the button too.
6. **Devices.** The camera and microphone lists come from `navigator.mediaDevices.enumerateDevices()` after joining, when the browser shows device names, and again on `devicesChanged`. Picking another device unpublishes the old track and publishes the new one.
7. **Errors.** `errors.ts` checks `err instanceof PurpleumeError` and switches on `err.code`, which TypeScript knows as a union of strings, to say what to do.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.ts`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself, so it slows a script down but does not stop one. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** On Vercel the client's address comes from the platform. `server/index.ts` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Keep it in the server's environment. Do not give it a name that starts with `VITE_`, and do not import `api/token.ts` from `src/`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `The token was refused` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `Run npm run build first` | `npm start` serves `dist/`. Build first, or use `npm run dev` |
| `ERR_UNKNOWN_FILE_EXTENSION ".ts"` | Node.js is older than 22.18. Update it |
| `Allow the camera and microphone` | Allow them for the site in the browser |
| `Could not reach purpleUMe` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the room and name checks, the identity and grants in the token, seats, the request limit), of the tile `Map` (one tile per video, detached and removed when a participant leaves) and of the error messages. No request goes to purpleUMe. `npm run typecheck` checks the page, the function and the server with `strict` on.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
