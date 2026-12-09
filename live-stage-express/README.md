# Live broadcast with audience participation, with Express

A host goes live from the browser or from OBS, and viewers watch. A viewer can raise a hand; the host brings them on stage, where they are on camera for everyone, and sends them back to the audience afterwards. One Express server signs the tokens and keeps the raised hands and the stage in memory; two plain JavaScript pages join with the browser SDK. purpleUMe checks the video of the host and of everyone on stage, and blurs or hides what it flags.

This is the [live-stage](../live-stage) example written as an Express app: the same pages, routes and rules, with the stage in the server's memory instead of Redis.

**On the Pro plan, the free allowance and the beta credit cover about 41 hours a month of a broadcast to 24 viewers during the beta** (25 people, the host's video moderated), or about 33 hours with one guest on stage; after the beta, the free allowance alone covers about 20 hours, or 16 with a guest. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: that many hours of broadcast, half with a guest on stage. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: the tokens (view-only for viewers, publishing for the host and the guests on stage), `/api/join`, `/api/token`, `/api/hand`, `/api/me`, `/api/leave-stage`, the host's routes under `/api/host/`, the pages and `GET /healthz` |
| [`store.mjs`](store.mjs) | Raised hands, the stage and the per-viewer request counters, in memory |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/index.html`](public/index.html), [`public/watch.js`](public/watch.js) | The viewer's page: watching, raising a hand, and joining again on stage and back, with `@purpleume/rtc` |
| [`public/host.html`](public/host.html), [`public/host.js`](public/host.js) | The host's page at `/host`: sign-in, going live, the OBS settings, raised hands and the stage |
| [`public/stage-view.js`](public/stage-view.js) | The video tiles, with what moderation is doing to each |
| [`test/`](test) | Tests of the store and of the routes, with a made-up secret and a fake REST client |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-stage-express
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters for `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/host, sign in with the passcode and click **Go live with camera**.
5. Open http://localhost:3000 in a private window, type a name and click **Watch**. Click **Raise hand**. On the host's page, click **Bring on stage**: the viewer's camera comes on and everyone sees them. **Send back** returns them to the audience.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same viewer; open more viewers in other browsers or private windows.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `live-stage-express/render.yaml`. Render asks for the two secrets, builds the [`Dockerfile`](Dockerfile), runs one instance and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `live-stage-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `TRUST_PROXY=1` in the service's variables, keep one replica, and give it a public domain.

## How it works

1. **One room.** Everyone joins the room `live-stage` (`ROOM_NAME` changes it). The server decides the room, the identity and what each token allows; the browser never sends any of them.
2. **The host** signs in with the passcode at `/host`. The server checks it and sets a signed, HTTP-only cookie for 12 hours; a router-level middleware on `/api/host` refuses every host route without it. Only with that cookie does the server give out the host's token, which may publish a camera and a microphone.
3. **Viewers** get a random value in a cookie. Their id, which is also their identity in the room, is an HMAC of that value (`viewerIdOf` in `app.mjs`): everyone in the room can see identities, and the cookie value itself would let someone raise a hand or leave the stage as that viewer. Their token has `grants: { publish: false, subscribe: true, sources: [] }`. They can watch, and nothing they send is accepted.
4. **Raise hand.** The page tells `/api/hand`, and from then on asks `/api/me` every 2 seconds. A hand whose page stops asking for 20 seconds disappears from the host's list. The host's page reads the list every 2 seconds.
5. **Bring on stage.** A participant's grants cannot be changed while they are connected: a token's grants are fixed when they join. So the server marks the viewer as on stage, and their page, on its next question, leaves the room, asks `/api/token` for a new token that can publish, and joins again with it. Each turn on stage has its own identity (`<viewer id>.stage-<random>`). The stage takes three guests at a time.
6. **Send back.** The server marks the guest as back in the audience, then removes their stage identity from the room with `participants.remove(room, identity, { ban: true })`. The page sees that it was removed, asks for a token again, gets a view-only one and joins again to watch. The ban keeps the stage identity out of the room until its token expires, so a stage token the page still holds cannot put the guest back on stage. A guest can also click **Leave the stage**.
7. **Moderation.** The tokens of the host, of the OBS broadcast and of the guests on stage turn moderation on for that participant's video (`moderation: true`), whatever the project's default is. Viewers publish nothing, so there is nothing to check. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, the person's own preview included, and the tile says so. A guest removed by a moderation `disconnect` action goes back to the audience. While your account's moderation is paused, the page says that video is not being checked.
8. **Limits.** Every viewer route counts requests per viewer and per IP address, and `express-rate-limit` allows 10 sign-in attempts per IP address in 10 minutes.
9. **The pages.** `public/watch.js` and `public/host.js` import `/rtc.js`, which the server serves from `node_modules/@purpleume/rtc/dist/index.js`: the SDK's ES module build has no imports of its own, so no bundler is needed. The tiles call `track.attach(element)` on a `<video>`, which is what lets the SDK blur or black out flagged video.

Raised hands travel through the server, not through the room: the server decides who is on stage, so it has to know. With hundreds of hands up at once, you could tell each viewer with [messages](https://purpleume.com/docs/messages/) (`rooms.sendMessage` with `to`) instead of having their pages ask.

## Broadcast from OBS

The host can go live from OBS Studio over WHIP instead of the camera in the browser. On the host's page, click **Broadcast from OBS**: the server makes a token for the identity `studio` that may publish, valid for 4 hours, and the page shows it with the address. In OBS, open **Settings > Stream**, choose the service **WHIP**, and enter the address as **Server** and the token as **Bearer Token**. Stop the camera on the host's page first, or both will be on stage.

The token is the stream key: OBS uses the same one every time it connects, so it lasts the whole broadcast instead of 10 minutes. Treat it like a password. For the encoder settings, see the [obs-broadcast](../obs-broadcast/) example and [WHIP](https://purpleume.com/docs/whip/).

## Before you go live

This example shows the mechanics. Running a public broadcast where viewers come on camera is your responsibility:

- **One process.** Raised hands, the stage and the request counters live in one Node process's memory, and are lost on restart: guests on stage then rejoin as viewers. Run a single instance; before you run several, move [`store.mjs`](store.mjs) to Redis (the [live-stage](../live-stage) example has a Redis store), because two processes would each hold half the hands.
- **Sign-in.** One shared passcode is a stand-in. Use your own sign-in for the host, and decide in `isHost()` in [`app.mjs`](app.mjs) who may host.
- **Viewers.** Anyone with the address can watch, on your bill. If your broadcast is not for everyone, check who may watch in `/api/join` and `/api/token`.
- **Terms and consent.** A guest on stage is seen by every viewer. Write terms for your viewers, and tell guests before their camera comes on.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the host's and the guests' video keeps flowing to every viewer unchecked; with `closed`, the server holds it back until moderation resumes, and the stage goes dark. The page shows a notice meanwhile. Choose the fail mode before you invite guests on stage, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example blurs or hides flagged video and leaves the rest to the host. Add a [webhook](https://purpleume.com/docs/webhooks/) for `moderation.flagged` if your service should send a guest back or remove the host by itself; mount it with `express.raw()` before `express.json()`, as in [random-chat-express](../random-chat-express).
- **Room size.** Every viewer is a participant. The number of people in a room [depends on your plan](https://purpleume.com/docs/concepts/).
- **Spending limit.** Set a spending limit in the dashboard, so that a crowd of viewers cannot run up your bill.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` and `X-Forwarded-Proto` itself, as Render's and Railway's do; then the per-IP limits work and the cookies are marked `Secure`.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set HOST_PASSCODE` | Put both in `.env` (or the service's variables) and restart |
| `HOST_PASSCODE must be at least 12 characters` | Choose a longer passcode |
| "Waiting for the host to go live" | The host has not clicked **Go live with camera**, or OBS is not streaming |
| The raised hand does not appear on the host's page | The viewer's page must stay open. Two tabs of the same window are the same viewer |
| `that hand is no longer up` | The viewer lowered the hand or closed the page |
| `the stage is full` | Send a guest back first; the stage takes three |
| `too many attempts, wait 10 minutes` | Ten wrong passcodes from one address; wait, or restart the server on your computer |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the store (raising and lowering hands, hands that time out, bringing on stage, the size of the stage, sending back, the counters) and of the routes with a made-up secret: the viewer's view-only token and its HMAC identity (a cookie holding the identity someone saw is refused), the stage token with its own identity and moderation, send back with `participants.remove` and `ban: true` (with the REST client replaced by a fake), the host cookie (no cookie and a forged one are refused), the host and OBS tokens, the request limits, and the 500 that names a missing setting. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [WHIP](https://purpleume.com/docs/whip/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
