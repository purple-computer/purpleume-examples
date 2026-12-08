# React recipe: mute controls and muted indicators

A Vite + React call with the mute controls a meeting needs: a control bar for your own microphone and camera, **Muted** and **Video off** on everyone's tile, and a host who can mute someone else through a server route. Built on the hooks of [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and the REST API, through [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-mute-unmute-react&project-name=recipe-mute-unmute-react&repository-name=recipe-mute-unmute-react&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20that%20makes%20whoever%20types%20it%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a host passcode. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`src/ControlBar.tsx`](src/ControlBar.tsx) | Your microphone and camera buttons, from `useMicrophone()` and `useCamera()`; a mute from the server replaces the button |
| [`src/Tile.tsx`](src/Tile.tsx) | One participant: the video or an avatar, the **Muted** and **Video off** badges, and the host's menu |
| [`src/Call.tsx`](src/Call.tsx) | Publishes the camera and microphone, draws a tile for each participant from `useParticipants()`, and sends the host's menu to `/api/mute` |
| [`src/App.tsx`](src/App.tsx), [`src/session.ts`](src/session.ts) | The join form, and the calls to `/api/token` and `/api/mute` |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token; the host passcode makes a host |
| [`api/mute.js`](api/mute.js) | `POST /api/mute`: checks that the caller is the host, then mutes or lifts the mute with `participants.mute` |
| [`api/_lib.js`](api/_lib.js) | Seats (identity and role, signed by the server) and the request limit |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-mute-unmute-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window. Join from one with the host passcode and from the other without it. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-mute-unmute-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Your own controls.** `ControlBar` reads `useMicrophone()` and `useCamera()`. **Mute** calls the microphone's `toggle()`, which mutes and unmutes a published track at once. **Stop video** calls the camera's `setMuted(true)`: the camera stays published and sends nothing, so the others get `trackMuted` and show your avatar. The labels come from `muted` in the hooks, not from the click.
2. **Everyone's tiles.** `useParticipants()` returns a new `ParticipantState` for a participant whose track was muted or unmuted, and the same object for everyone else. `Tile` is wrapped in `memo`, so only the tile of the person who changed is drawn again. **Muted** shows when `microphone.muted` is true or no microphone is published; the avatar replaces the video when `camera.muted` is true or no camera is published. A participant who leaves drops out of the list, and with them their state.
3. **The host.** Whoever joins with `HOST_PASSCODE` gets a seat with the role `host`. The seat is the identity and the role with an HMAC of both and the room, made by `api/token.js`, so the page cannot write one itself. The role also goes into the token's metadata so that every tile can show **Host**, but the server never trusts that.
4. **Host mute.** The host's menu posts the room, the host's seat, the target identity and the source to `/api/mute`. `api/mute.js` checks the seat and calls `participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. The muted participant's `useMicrophone()` turns `mutedByServer` true, and `ControlBar` shows **Microphone muted by the host** instead of the button. Everyone else sees **Muted** on that tile.
5. **Lifting it.** A mute from the server holds for that identity and source until the room closes, even if the person publishes again or rejoins. Only the server can lift it: **Allow microphone** posts `muted: false`, and the person's own button comes back. While the mute holds, their `setMuted(false)` would fail with `forbidden`.
6. **Reconnecting.** The SDK asks `getToken` for a new token when it reconnects. The page sends its seat back and gets a token for the same identity and role.

## Before you go live

- **Who is the host.** A shared passcode is enough to try the recipe. In your application, take the role from your own user record in `api/token.js`, and keep the role in the seat (or your session) so that `api/mute.js` can check it.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `wrong host passcode` | Type the value of `HOST_PASSCODE`, or leave the field empty to join as a guest |
| `Mute failed: only the host can mute others` | Join with the host passcode |
| `Mute failed: not_found` | That person has already left the room |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `too many requests, slow down` | Wait a minute; each IP address gets 20 requests a minute |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token and mute functions (roles, seats, who may mute, what goes to the REST API) and of `ControlBar` and `Tile` (the labels follow the track, the badges, the host's menu). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [REST API](https://purpleume.com/docs/api/).
