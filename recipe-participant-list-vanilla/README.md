# A live participant list in plain JavaScript

A side panel that lists who is in the call: you first, then everyone else in the order they came, each with a microphone and camera badge and a connection quality dot. When someone leaves, a line says why: they left, were removed, lost their connection. One HTML page with the browser SDK from a CDN, and a small token function.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-participant-list-vanilla&project-name=recipe-participant-list-vanilla&repository-name=recipe-participant-list-vanilla&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/roster.js`](public/roster.js) | The list's state: a `Map` of participants in join order, reconciling after a reconnect, the badge states and the leave lines |
| [`public/index.html`](public/index.html) | The page: seeds the list from the room, updates it on every room event and draws it again |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with the name in it |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-participant-list-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two or three windows (a normal one, a private one, another browser), type a name in each and click **Join**. Click **Mute** in one and watch its badge change in the others; click **Leave** and watch the line that appears. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-participant-list-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The starting state.** `Room.connect` resolves with `room.remoteParticipants` already filled. The page seeds the roster with `room.localParticipant` and those participants. `participantJoined` fires only for people who come later.
2. **One render function.** `render()` reads the roster and nothing else: it builds a row per participant, replaces the list's children and sets the count. Every event that changes something calls it, which keeps the code short.
3. **Joins and leaves.** `participantJoined` adds to the roster; `participantLeft` removes and adds a line from its `reason`: `left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced`, `reconnect`, and a default for reasons a newer server may add.
4. **Microphone and camera.** Each badge reads `participant.getPublication('microphone' | 'camera')`: no publication is "off", `muted` is "muted". `trackPublished`, `trackUnpublished` and `trackMuted` (which fires on mute and unmute) call `render()`. **Mute** uses `setMuted`, so the track stays published and the others see "muted", not "off".
5. **Connection quality.** `participant.connectionQuality` is `excellent`, `good`, `poor` or `lost`; the `connectionQuality` event redraws the dots.
6. **Names.** The token carries the name typed at Join, and the SDK gives it back as `participant.name`. The identity stays an id (`guest-<uuid>`) that names can be looked up by.
7. **Reconnecting.** On `reconnecting` the list is greyed out. On `reconnected` the SDK has caught up with the room, and `Roster.reconcile` keeps who is still there in their places, adds newcomers and drops the rest, with a "left while you were reconnecting" line.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Names and roles from your data.** Put your user id in the token as the identity and look up names, pictures and roles in your own data, or put a display name in the token's `name` as here. A name in the token is fixed until the person joins again.
- **Large rooms.** Redrawing the whole list on each event suits meeting-sized rooms. For a hundred people, update only the row that changed and group redraws with `requestAnimationFrame`.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Your own row shows "off" for a moment | The camera and microphone are still starting; the row changes when they are published |
| Someone stays in the list after closing their tab | The SDK leaves the room when the page closes. A browser that was killed is dropped after the server's resume window, about a minute, with the reason `timeout` |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, grants, seats, the request limit) and of the roster (order, keeping places, reconciling after a reconnect, badge states, the leave lines). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [reconnection](https://purpleume.com/docs/reconnection/), [server SDKs](https://purpleume.com/docs/server-sdks/).
