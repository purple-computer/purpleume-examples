# Spotlight layout in plain JavaScript

A call page that puts one video large on a stage and the others small in a strip below it. Each viewer can click a small video to pin it for themselves, and a host can put someone on everyone's stage with **Spotlight for everyone**, sent as a room message. With nothing pinned, a screen share goes on the stage, otherwise whoever arrived first. One HTML page with the browser SDK from a CDN, a small module that decides what goes on the stage, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-spotlight-layout&project-name=recipe-spotlight-layout&repository-name=recipe-spotlight-layout&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the host passcode. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/stage.js`](public/stage.js) | `chooseStage()`, the order that decides the stage (your pin, the host's spotlight, a screen share, the first to arrive), and the spotlight message format |
| [`public/index.html`](public/index.html) | The page: joins with adaptive stream, one tile per video, `render()` that moves tiles between the stage and the strip, and the host's spotlight messages |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the host passcode, and signs a token with `@purpleume/server`; only hosts may send messages |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-spotlight-layout
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and join with the host passcode. Open it in two private windows (or another browser) and join without one. In the host's window, click **Spotlight for everyone** on a guest's tile: that guest moves to the stage in every window. In a guest window, click a small video to pin it for yourself only. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-spotlight-layout/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One tile per video.** On `trackSubscribed` the page wraps `track.attach()` in a tile keyed by identity and source, so a camera and a screen share of the same person are two tiles. Your own camera and screen share get tiles too.
2. **One decision.** `chooseStage()` in `stage.js` returns the tile for the stage, in this order: the tile you pinned, the host's spotlight (their screen share if they have one, otherwise their camera), someone else's screen share, then whoever arrived first. A tile whose camera is muted (`trackMuted`) is skipped, so the stage falls back when the person on it turns the camera off or leaves.
3. **Moving, not re-creating.** `render()` moves the chosen tile into the stage and the others into the strip. A video element keeps playing when it moves. It runs on every change: a click, a message, `trackSubscribed`, `trackMuted`, `participantLeft` and the end of a screen share.
4. **Simulcast follows the size.** The page connects with `adaptiveStream: true`. The SDK watches the size of each video element and asks for the matching simulcast layer: the stage receives the full picture and the strip a quarter of it, so a large room does not cost every viewer full resolution for every tile.
5. **The host's spotlight.** **Spotlight for everyone** calls `room.sendMessage('{"identity":"..."}', { topic: 'spotlight' })`. Every page handles the `message` event, and `readSpotlight()` accepts it only from an identity that starts with `host-` (or from your server through the REST API, which has no sender). Guests' tokens have `message: false`: they receive the spotlight and cannot send one. **Clear spotlight** sends `null`.
6. **People who join later.** Messages are not stored. When someone joins, the host's page sends them the current spotlight with `to: identity`, and tries again for a few seconds while `recipients` is 0, because the newcomer's messages may still be opening.
7. **The token.** `/api/token` makes a new identity, `host-<uuid>` with the right passcode and `guest-<uuid>` without, and signs a token for the room `spotlight-<room>` that allows the camera, the microphone and a screen share. A "seat" (the identity with an HMAC) lets the SDK get a new token for the same identity when it reconnects, so a host stays a host.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who may get a token, and who is a host.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit, and makes a host of whoever knows the passcode. Replace both with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room and whether they host it, and take the identity from your user id.
- **Keep the spotlight on your server too.** If no host is in the room, a newcomer has no one to tell them the spotlight. Store it with the room on your server and return it with the token, or send it from your server with the REST API (`rooms.sendMessage`) when someone joins (the `participant.joined` webhook).
- **Pin or spotlight first.** Here your own pin wins over the host's spotlight. For a webinar where the host decides the view, swap the first two checks in `chooseStage()`.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE (12 characters or more) on the server to have hosts` | Add `HOST_PASSCODE` to `.env` and restart, or leave the passcode field empty to join as a guest |
| `wrong host passcode` | Check the passcode, or leave the field empty to join as a guest |
| No **Spotlight for everyone** buttons | You joined without the passcode; only hosts get them |
| The spotlight moves in the host's window only | The guests joined before messages opened on the host's side, or the host's network blocks the messages connection. Check that the host's status line says "as a host", and reload the guest windows |
| `room: 3 to 40 lowercase letters, digits or dashes` | Change the room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of `chooseStage()` and the spotlight messages, of the token function (identities, grants, the host passcode, seats, the request limit), and of `server.mjs` started with a made-up secret. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [messages](https://purpleume.com/docs/messages/), [simulcast](https://purpleume.com/docs/simulcast/), [server SDKs](https://purpleume.com/docs/server-sdks/).
