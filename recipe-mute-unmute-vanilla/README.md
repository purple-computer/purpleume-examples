# Mute and camera-off buttons in plain JavaScript

A call page with **Mute** and **Camera off** buttons, M and V as shortcuts, and push to talk on the space bar. Every tile shows the state of that person's tracks: a **Mic off** badge when their microphone is muted, and a placeholder with their initials when their camera is off. One HTML file with no build step, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-mute-unmute-vanilla&project-name=recipe-mute-unmute-vanilla&repository-name=recipe-mute-unmute-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/index.html` is served as a static file and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, the two buttons and the shortcuts, and `render()`, the one function that turns a publication's muted state into a tile |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-mute-unmute-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, type a name in each and click **Join** in both. Use headphones. Click **Mute** in one window and watch the badge appear on that person's tile in the other.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-mute-unmute-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Publish once, then mute.** After joining, the page publishes the camera and the microphone one time. The buttons call `room.localParticipant.setMuted('microphone' | 'camera', muted)`: the track stays published and sends nothing, so unmuting is instant and nothing is negotiated again. The browser's camera light stays on while the camera is muted.
2. **The event is the truth.** The tiles never change on a click. `trackMuted` fires for every publication, yours included, and `render()` reads `publication.muted` and sets `data-mic` and `data-camera` on the tile; the CSS shows the badge and the placeholder from those attributes. A reconnect, a failed toggle or a mute by the server change the state without a click, and the tiles still match.
3. **People who were muted before you came.** When you join, the page draws a tile for everyone in `room.remoteParticipants` and renders each of their publications, so someone who muted before you arrived shows the badge at once. `trackPublished` covers tracks published later.
4. **A mute held by the server.** Your server can mute someone's track through the REST API (participants: mute a track). That mute lasts for that identity and source until the room closes, and only the server can lift it. The page sees it as `publication.mutedByServer`: the button is disabled, a line says so, and `setMuted(..., false)` would reject with `forbidden`.
5. **Shortcuts.** M and V toggle the microphone and the camera, except while the focus is in a text field or a modifier key is held. While you are muted, holding the space bar unmutes until you let go; leaving the window mutes again, because the key-up would never arrive.
6. **The token.** On **Join**, the page posts the room and the name to `/api/token`. The function makes a new identity (`guest-<uuid>`) and signs a token for the room `mute-<room>` that allows the camera and the microphone and nothing else. A "seat" (the identity with an HMAC) lets the SDK get a new token for the same identity when it reconnects.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.3` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **Muting other people.** To let a host mute someone, add an endpoint on your server that checks the caller is the host and then mutes the target's microphone with the REST API (`participants.mute(room, identity, { muted: true, sources: ['microphone'] })` in `@purpleume/server`). The page here already shows that mute correctly, on both sides.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| M, V or the space bar do nothing | Click the page outside the form fields first; the shortcuts are ignored while a field has the focus |
| **Mute** is greyed out and a line says the host muted you | Your server muted the track through the REST API. Only the server can unmute it |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: the identity and grants in the token, seats, the room and name checks, and the request limit. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/).
