# Group video meeting with Express

The [group-video-call](../group-video-call) meeting app on one Express server, with plain JavaScript pages instead of Next.js and React. Someone creates a meeting link, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc). It needs no database and no bundler.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`app.mjs`](app.mjs) | The Express app: `POST /api/meetings`, `/api/meetings/:id/join`, `/api/meetings/:id/token`, the meeting page `/m/:id`, `/rtc.js` and `GET /healthz` |
| [`meetings.mjs`](meetings.mjs) | Meeting ids (a random part and a MAC of it) and the signed attendee cookie |
| [`server.mjs`](server.mjs) | Reads the settings from the environment and starts the app |
| [`public/index.html`](public/index.html) | Creates a meeting link with the host passcode |
| [`public/meeting.html`](public/meeting.html), [`public/meeting.js`](public/meeting.js) | The lobby, the grid with pages, the presenter layout, mute, camera, screen share, device menus, leave and the active speaker meters |
| [`public/layout.js`](public/layout.js), [`public/speaker.js`](public/speaker.js) | Columns and pages of the grid, and the active speaker rules; the page and the tests import the same files |
| [`test/`](test) | Tests of the routes, the meeting ids, the cookie, the grid and the active speaker |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The container, the Render Blueprint and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-express
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and press **New meeting**. Open the link, type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-express/render.yaml`. Render asks for the two values, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `group-video-call-express`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link is a 404 on the page and on the token route.
2. **Who joins.** Anyone with the link enters a name. `POST /api/meetings/:id/join` makes a random identity and keeps it with the meeting id and the name in a signed, HTTP-only cookie. The browser never picks a room or an identity.
3. **The token.** `POST /api/meetings/:id/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `new AccessToken({ apiSecret }).mint()`: `sources: ['camera', 'microphone', 'screen']`, `message: false`, valid for ten minutes. The page calls it to join, and passes the same function as `getToken`, which the SDK calls when a reconnect needs a fresh token.
4. **The page without a bundler.** `public/meeting.js` imports `/rtc.js`, which the server serves from `node_modules/@purpleume/rtc/dist/index.js`: the SDK's ES module build has no imports of its own.
5. **The lobby.** Before joining, the page previews the camera with `getUserMedia` and lists the devices. After `Room.connect`, the chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })`. In the call, the `devicesChanged` event refreshes the device menus when a headset or webcam is plugged in or removed; choosing another device unpublishes the track and publishes it again from the new one.
6. **The grid.** The page draws everyone, you first, from `room.localParticipant` and `room.remoteParticipants`, again on each participant and track event. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Cameras use simulcast, so each viewer receives the layer that fits its bandwidth. Microphones play from hidden audio elements made with `track.attach()`.
7. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`public/speaker.js`](public/speaker.js) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
8. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
9. **Connection.** Each tile has a dot from `connectionQuality`. While the SDK restores a lost connection (`reconnecting`) the page shows a banner, and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts: signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Limits.** Add a rate limit such as `express-rate-limit` on `/api` if the passcode route is reachable from the internet, and set a spending limit in the dashboard.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-Proto` itself, as Render's and Railway's do; then the cookie is marked `Secure`.
- **HTTPS.** Browsers allow the camera, the microphone and screen sharing only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` (or the service's variables) and restart |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `No such meeting.` | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of meeting ids (a changed or made-up id names no room), of the routes (the host passcode, the name, the token's room, identity, lifetime and grants, and no token without the cookie, with a forged cookie or with the cookie of another meeting), of the grid's columns and pages, and of the active speaker rules. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
