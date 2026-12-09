# Move a React app from Twilio Video to purpleUMe

A Vite + React call as it looks after leaving Twilio Video. It keeps the shape most twilio-video React apps have: one hook that connects and keeps the room, the participants and its state, participant components that attach tracks to their own `<video>` and `<audio>` elements, and a status callback handler on the server. The hook now runs on [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) with the events renamed, and the status callbacks come from signed purpleUMe webhooks translated into the fields your Twilio handler read. The page shows each event under its new name next to the old one.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-twilio-video&project-name=from-twilio-video&repository-name=from-twilio-video&env=PURPLEUME_API_SECRET,PURPLEUME_WEBHOOK_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20of%20your%20webhook%20endpoint%20(whsec_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the signing secret of your webhook endpoint. On Vercel, Vite builds the page and `api/token.js` and `api/webhooks.js` run as functions.

| File | What it does |
| --- | --- |
| [`src/useVideoRoom.ts`](src/useVideoRoom.ts) | The room hook: `Room.connect` with `getToken`, the renamed events, publishing camera and microphone, a StrictMode-safe leave |
| [`src/Call.tsx`](src/Call.tsx) | Participant tiles from the publications, `track.attach(el)` and `track.detach(el)` in an effect, **Mute**, the event log |
| [`src/App.tsx`](src/App.tsx) | The join form |
| [`api/token.js`](api/token.js) | `POST /api/token`: a token with the room inside, in place of the `AccessToken` with a `VideoGrant` |
| [`api/webhooks.js`](api/webhooks.js) | `POST /api/webhooks`: checks the signature on the raw body, drops repeats, passes the event to your old handler |
| [`api/_status-callback.js`](api/_status-callback.js) | `toStatusCallback`: a purpleUMe event as `StatusCallbackEvent`, `RoomName`, `ParticipantIdentity` and the rest |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same two functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### The token

| Twilio Video | purpleUMe |
| --- | --- |
| Account SID, API key SID and API key secret | One API key secret (`pum_sk_...`) of a purpleUMe project |
| `new AccessToken(accountSid, keySid, keySecret, { identity, ttl })` | `new AccessToken({ apiSecret }).mint({ room, identity, name, ttl, grants })` |
| `addGrant(new VideoGrant({ room }))`, the room optional | `room` in `mint`, required: one token, one room |
| Everyone may publish | `grants`: `publish`, `subscribe`, `sources`, `message`; `publish: false` makes a viewer |
| Only the identity | Also a display name (`name`) and `metadata`, which the others receive |

### The client

| `twilio-video` | `@purpleume/rtc` |
| --- | --- |
| `connect(token, { name, audio, video })` | `Room.connect(token, { getToken })`, then `publishCamera()` and `publishMicrophone()` |
| Fetching a new token before the old one expires | `getToken`: called only when a reconnect needs a fresh token. Expiry does not end a call |
| `room.participants` (by sid) | `room.remoteParticipants` (by identity) |
| `participant.tracks`, `publication.isSubscribed`, `publication.track` | `participant.publications`, `getPublication('camera')`, `publication.subscribed`, `publication.track` |
| `participantConnected`, `participantDisconnected` | `participantJoined`, `participantLeft` (with a `reason`: `left`, `kicked`, `banned`, `timeout` and more) |
| `trackSubscribed` and `trackUnsubscribed`, on each participant | `trackSubscribed` and `trackUnsubscribed`, on the room, for everyone |
| `trackDisabled`, `trackEnabled` | `trackMuted` with `muted: true` or `false` |
| `trackSwitchedOff`, `trackSwitchedOn` | `trackPaused`, `trackResumed`: the server stopped sending a track the downlink cannot carry |
| `reconnecting`, `reconnected`, `disconnected` | The same names; `disconnected` carries a `reason` |
| `track.attach(el)`, `track.detach(el)` | The same calls |
| `localVideoTrack.disable()`, `enable()` | `localParticipant.setMuted('microphone', true)` and `false`: the track stays published |
| `unpublishTrack` and `track.stop()` | `localParticipant.unpublish('camera')`: the SDK stops the capture |
| `createLocalVideoTrack`, `createLocalAudioTrack` | `publishCamera(options)`, `publishMicrophone(options)`, or `publishTrack(mediaStreamTrack, { source })` for a track you made |
| `LocalDataTrack`, `dataTrack.send`, the remote track's `message` | `room.sendMessage(payload, { topic, to })` and the `message` event; connect with `messages: true` and give the `message` grant ([messages](https://purpleume.com/docs/messages/)) |
| Network Quality API, `networkQualityLevelChanged` | The `connectionQuality` event (`excellent`, `good`, `poor`, `lost`) and `room.getStats()` |
| `dominantSpeakerChanged` | Built in the page; see the [active speaker recipe](../recipe-active-speaker-react/) |
| Bandwidth profile | Simulcast is on; `publication.setQuality()` and `setPriority()` per track ([simulcast](https://purpleume.com/docs/simulcast/)) |

### Your server

| Twilio Video | purpleUMe |
| --- | --- |
| Room types (`group`, `group-small`, `peer-to-peer`, `go`) and `maxParticipants` | One kind of room; the size comes from your plan (Free 10, Pro 25, Business 100) |
| Creating a room with the REST API | Nothing to create: a room starts with its first participant and ends with the last |
| `rooms(sid).update({ status: 'completed' })` | `client.rooms.close(room)` |
| `rooms(sid).participants(identity).update({ status: 'disconnected' })` | `client.participants.remove(room, identity)`, with `ban: true` to keep them out until their tokens expire |
| Status callback URL, `X-Twilio-Signature` | A webhook endpoint in the dashboard; `Purpleume-Signature` on the raw body |
| `room-created`, `room-ended` | `room.started`, `room.finished` (with the session's usage) |
| `participant-connected`, `participant-disconnected` | `participant.joined`, `participant.left` (with `reason` and `durationSeconds`) |
| `track-added`, `track-removed` | `track.published`, `track.unpublished` |
| `track-enabled`, `track-disabled` | Not sent as webhooks; the clients see `trackMuted` |
| Recordings and compositions | A recorder participant you run in Go or Python: [Go recorder](../go-recorder/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-twilio-video
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. Click **Mute** and then **Leave** in one window and watch the event log in the other. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4201 ([`vite.config.ts`](vite.config.ts)).

### Webhooks

purpleUMe delivers webhooks to a public HTTPS address only, so try this part on Vercel or Render. In the dashboard, add an endpoint with the URL `https://<your app>/api/webhooks`, copy its signing secret (`whsec_...`) into `PURPLEUME_WEBHOOK_SECRET`, and send a test event. Each room and participant event then shows in the function's log as `[status callback] participant-connected <room> <identity>`.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-twilio-video/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `PURPLEUME_WEBHOOK_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **One token, one room.** The page posts the room and a name to `/api/token`. The server picks the identity, signs a token for that room with camera and microphone, and returns a seat (an HMAC of the identity) so that a reconnect gets a token for the same identity.
2. **The hook.** `useVideoRoom` calls `Room.connect(token, { getToken })` once per join. React StrictMode mounts twice in development; the hook keeps one connection per join and leaves only when the component is really gone.
3. **Events on the room.** A twilio-video app subscribed to `trackSubscribed` on every participant as they arrived. Here the room reports everybody's tracks, so the hook adds its listeners once. `trackMuted` replaces `trackDisabled` and `trackEnabled`.
4. **Attaching.** `ParticipantTile` reads `getPublication('camera')` and `getPublication('microphone')` and gives each track to a small component that calls `track.attach(el)` in an effect and `track.detach(el)` in its cleanup, as before. People who were in the room before you are in `room.remoteParticipants` when `connect` resolves.
5. **Status callbacks.** `api/webhooks.js` reads the body as raw bytes, checks the signature, drops an event id it has seen, and hands `toStatusCallback(event)` to `onRoomEvent`, your old handler. The fields keep their Twilio names; sids are purpleUMe's (`rm_...`, `pa_...`). Events Twilio had no callback for are answered `204` and ignored.

## Before you go live

- **Your sign-in.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Put back the check your Twilio token endpoint had and use your user id as the identity.
- **Sids in your database.** If you stored Twilio room or participant sids, store purpleUMe's session ids (`rm_...`, `pa_...`) in their place, or key on the room name and identity, which you choose.
- **Repeats and order.** Webhooks are retried until your endpoint answers `2xx`, and can arrive out of order. The in-memory set here forgets on restart; put a unique index on the event id in your database, and sort by `Timestamp`.
- **Missed events.** While an endpoint is disabled, nothing is queued for it. Read `GET /v1/events` to catch up ([webhooks](https://purpleume.com/docs/webhooks/#recover-missed-events)).
- **Running both.** A Twilio client and a purpleUMe client cannot see each other. Move whole rooms at a time, then remove the Twilio credentials.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secrets.** Do not give them names that start with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. Twilio credentials do not work |
| `/api/webhooks` answers `400` | The signing secret is not the endpoint's, or something parsed the body before the check |
| `/api/webhooks` answers `500` | Set `PURPLEUME_WEBHOOK_SECRET` |
| No `[status callback]` lines | Check the endpoint's delivery log in the dashboard; deliveries go to public HTTPS addresses only |
| `limit_exceeded` | The room is full for your plan |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the room inside the token, the grants, seats, the request limit), of `toStatusCallback` (every room, participant and track event, the duration and the reason, events without a callback), of the webhook function (a signed delivery reaches the handler once, wrong secret, old timestamp, changed body, unknown types, no secret) and of `useVideoRoom` with a fake `Room` (connect and publish, the renamed events in the log, reconnecting, the reason of the end, one connection under StrictMode). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [Web SDK](https://purpleume.com/docs/web-sdk/), [webhooks](https://purpleume.com/docs/webhooks/), [reconnection](https://purpleume.com/docs/reconnection/).
