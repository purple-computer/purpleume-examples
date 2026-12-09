# Move a React app from the Vonage Video API to purpleUMe

A Vite + React appointment call as it looks after leaving the Vonage Video API (formerly OpenTok). The room name is derived from the appointment id, so nothing is created or stored ahead of time. Vonage's token roles become grants and metadata, the publisher and subscriber objects that inserted their own video into your divs become `<VideoTrack>` elements that React owns, signals become room messages with `to`, and the moderator's force mute becomes a call from your server that only your server can lift. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-vonage&project-name=from-vonage&repository-name=from-vonage&env=PURPLEUME_API_SECRET,MODERATOR_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20for%20moderators&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a passcode for moderators. On Vercel, Vite builds the page and `api/token.js` and `api/mute.js` run as functions.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `POST /api/token`: in place of `createSession` plus `generateToken`; `ROLE_GRANTS` for publisher, subscriber and moderator; the role in the metadata (was connection data) |
| [`api/mute.js`](api/mute.js) | `POST /api/mute`: checks the moderator's proof and calls `participants.mute`, in place of `forceMuteStream` |
| [`api/_lib.js`](api/_lib.js) | `roomForAppointment` (`812` is `appt-812`), seats, the moderator's proof, the request limit |
| [`src/Call.tsx`](src/Call.tsx) | Publishing (was `initPublisher` and `session.publish`), one tile per participant with its role, **Mute** and **Allow to speak** for the moderator, "Muted by the moderator" for the muted |
| [`src/Chat.tsx`](src/Chat.tsx), [`src/signal.ts`](src/signal.ts) | Signals as messages on the `chat` topic, to everyone or to one person |
| [`src/App.tsx`](src/App.tsx), [`src/session.ts`](src/session.ts) | The join form, `RoomProvider` (was `initSession` and `connect`), the token and mute requests |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same two functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### Sessions and tokens

| Vonage Video API | purpleUMe |
| --- | --- |
| `createSession({ mediaMode: 'routed' })`, then store the session id with the appointment | Nothing to create or store: `roomForAppointment(812)` is the room `appt-812`. A room starts with its first participant and ends with the last |
| API key and secret, or an application id and private key | One API key secret (`pum_sk_...`), on the server only |
| `generateToken(sessionId, { role, data, expireTime })` | `new AccessToken({ apiSecret }).mint({ room, identity, name, metadata, ttl, grants })` |
| Role `publisher` | `grants: { publish: true, ... }` |
| Role `subscriber` | `grants: { publish: false }` |
| Role `moderator` | Publisher grants, plus routes on your server that check the moderator ([`api/mute.js`](api/mute.js)) |
| `data` (connection data) | `metadata` (up to 1024 characters), read as `participant.metadata`; `name` for the display name |
| `connection.connectionId` | `identity`, which you choose and which stays the same across reconnects |
| `expireTime` | `ttl` in seconds. Expiry matters only when joining |

### The client

| `@vonage/client-sdk-video` / `opentok.js` | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `OT.initSession(appId, sessionId)`, `session.connect(token)` | `<RoomProvider getToken>`, or `Room.connect(token, { getToken })` |
| `OT.initPublisher('publisher', { insertMode })`, `session.publish(publisher)` | `useCamera().start()`, `useMicrophone().start()`; your own `<VideoTrack track>` shows the preview |
| `streamCreated`, then `session.subscribe(stream, 'subscribers', options)` | Tracks arrive subscribed; `useParticipants()` lists them and `<VideoTrack>` plays them where React puts it |
| `streamDestroyed` | `trackUnsubscribed` |
| `connectionCreated`, `connectionDestroyed` | `participantJoined`, `participantLeft` (with a `reason`) |
| `sessionReconnecting`, `sessionReconnected` | `reconnecting`, `reconnected`; `getToken` supplies a fresh token when needed |
| `sessionDisconnected` (`clientDisconnected`, `forceDisconnected`, `networkDisconnected`) | `disconnected` with `client_initiated`, `kicked`, `reconnect_failed` and other reasons |
| `publisher.publishAudio(false)` | `useMicrophone().setMuted(true)` or `toggle()` |
| `stream.hasAudio`, `stream.hasVideo`, `stream.videoType` | `participant.microphone?.muted`, `participant.camera`, the track `source` (`camera` or `screen`) |
| `initPublisher(el, { videoSource: 'screen' })` | `useScreenShare().start()` or `publishScreen()`, from a click |
| `session.signal({ type, data, to: connection })` | `room.sendMessage(payload, { topic: type, to: [identity] })`, or `send` of `useMessages(type)` |
| `signal:<type>` events | `useMessages(type)`, or the `message` event with its `topic` |
| Signal `data` up to 8 kB, `type` up to 128 characters | Payload up to 4096 bytes, topic up to 64 of `A-Z a-z 0-9 _ . : -` (`typeFitsTopic` checks yours) |
| `session.forceMuteStream(stream)`, `forceMuteAll()` | Your server: `client.participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. It holds until the room closes or your server lifts it, also when they publish again or rejoin |
| `session.forceDisconnect(connection)` | Your server: `client.participants.remove(room, identity)`, with `ban: true` to keep them out until their tokens expire |
| `session.forceUnpublish(stream)` | Your server: `participants.mute` for that source |

### Your server

| Vonage Video API | purpleUMe |
| --- | --- |
| Session monitoring: `connectionCreated`, `connectionDestroyed` | `participant.joined`, `participant.left` webhooks (with `metadata`, `reason`, `durationSeconds`) |
| Session monitoring: `streamCreated`, `streamDestroyed` | `track.published`, `track.unpublished` |
| Archiving | A recorder participant you run in Go or Python: [Go recorder](../go-recorder/) |
| Live streaming broadcasts (HLS, RTMP) | A Go participant: [WebRTC to HLS](../webrtc-to-hls/) |
| Live captions | A Python participant that hears the room and sends captions with `send_transcript` ([join from the server](https://purpleume.com/docs/join-from-server/)) |
| SIP interconnect | Another service: purpleUMe rooms take WebRTC clients and [WHIP](https://purpleume.com/docs/whip/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-vonage
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `MODERATOR_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and join appointment `812` as **Moderator** with the passcode. Open it in a private window and join the same appointment as **Publisher**. Click **Mute** on the publisher's tile: the publisher's button says **Muted by the moderator** and cannot be clicked until you click **Allow to speak**. Send a message to everyone and one to the publisher only. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4204 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-vonage/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `MODERATOR_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The room from the appointment.** The page posts the appointment id. `roomForAppointment` names the room `appt-<id>`; nothing is looked up, and two people with the same appointment meet in the same room.
2. **Roles.** A publisher may send camera, microphone and screen; a subscriber watches (`publish: false`) and can still send messages; a moderator publishes and, with `MODERATOR_PASSCODE`, also gets an HMAC proof for `/api/mute`. The role is written to the token's `metadata`, where every page reads it, as Vonage's connection data.
3. **React owns the video.** Vonage's publisher and subscriber objects created their own elements inside the div you named. Here `useParticipants()` gives every participant's tracks and `<VideoTrack>` renders a `<video>` where your layout puts it, so the CSS is yours.
4. **Signals.** The signal type is the topic (`chat`). `send(payload)` reaches everyone; `send(payload, { to: [identity] })` reaches that person only, where Vonage took a connection object. The sender in `from` is filled in by purpleUMe's servers.
5. **Force mute.** **Mute** posts the moderator's proof to `/api/mute`, which calls `participants.mute` for the microphone. The muted participant's SDK reports `mutedByServer`, so the button says **Muted by the moderator** and is disabled; trying to unmute would be refused. **Allow to speak** sends `muted: false`.
6. **Reconnecting.** A seat (an HMAC of the identity) lets `getToken` fetch a fresh token for the same identity and role when a reconnect needs one.

## Before you go live

- **Who may join, who moderates.** `/api/token` gives a publisher or subscriber token to anyone who knows the appointment id, and the moderator role to whoever knows `MODERATOR_PASSCODE`. Check your sign-in there: is this appointment theirs, and are they its host.
- **The force mute is stronger.** A server mute holds for that identity and microphone until the room closes, through republishing and rejoining, and the participant cannot lift it. Show it in the UI as here, and give moderators the way back.
- **Messages are not stored.** Signals were not either; keep chat in your backend if people who join later should see it.
- **Running both.** A Vonage client and a purpleUMe client cannot see each other. Move whole appointments at a time, then stop creating sessions.
- **Webhooks.** Create an endpoint in the dashboard, verify the signature on the raw body, de-duplicate on the event `id`, and map the session monitoring events as in the table. The [webhook receiver example](../webhooks/) has the code.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong moderator passcode` | Type the server's `MODERATOR_PASSCODE`, or join as publisher |
| `only the moderator may mute others` | The page has no moderator proof; join as moderator |
| `appointment: 1 to 40 letters, digits or dashes` | Use the appointment id as it is in your records, without spaces |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. Vonage credentials do not work |
| `limit_exceeded` | The room is full for your plan |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for Vonage's servers do not apply |

## Test

```sh
npm test
```

runs the tests of the token function (the room from the appointment, the grants and metadata of each role, the moderator only with the passcode and with a proof, seats, the checks, the request limit), of the mute function with a recorded REST client (mute and lift, forged or misplaced proofs, bad input, someone already gone) and of the signal helpers (payloads, which signal types fit as topics, the role from the metadata). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
