# Move a React app from the Zoom Video SDK to purpleUMe

A Vite + React video session as it looks after leaving the Zoom Video SDK. The signature endpoint that signed a Zoom JWT with the SDK key and secret now signs a purpleUMe token from the same payload: the session topic becomes the room, `role_type` decides who is the host, and `user_identity` becomes the identity. In the page, the canvas that `renderVideo` drew on gives way to one `<video>` per track from [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), and the chat client moves to room messages, to everyone or to one person. What the host did from the client (mute someone, remove them, end the session) goes through your server, which checks who asks and calls the REST API. The tables below map each piece of the Video SDK to what replaces it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-zoom-sdk&project-name=from-zoom-sdk&repository-name=from-zoom-sdk&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret, and the passcode that makes someone the host. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`api/_zoom.js`](api/_zoom.js) | `fromZoomSignature`: the payload of a Video SDK JWT in, the room, identity, host flag, metadata and grants out, and a list of what has no place in a purpleUMe token; `roomForTopic` for topics that are not room names |
| [`api/token.js`](api/token.js) | `POST /api/token`: the payload the app signed for Zoom, translated and signed for purpleUMe; no signature and no SDK key in the answer |
| [`api/host.js`](api/host.js) | `POST /api/host`: the host's Mute, Allow to unmute, Remove and End session for all, checked against the host's seat and done with `participants.mute`, `participants.remove` and `rooms.close` |
| [`src/App.tsx`](src/App.tsx) | The join form (topic, name, host passcode), and `RoomProvider` in place of `createClient`, `init` and `join` |
| [`src/Call.tsx`](src/Call.tsx) | One tile per person and per screen share in place of the shared canvas, the controls, the host badge and menu |
| [`src/Chat.tsx`](src/Chat.tsx), [`src/chatPayload.ts`](src/chatPayload.ts) | The chat client's `sendToAll` and `send(text, userId)` on `useMessages('chat')`, with `to` for one person |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### The signature endpoint

| Zoom Video SDK | purpleUMe |
| --- | --- |
| SDK key and SDK secret; the key also went to the page | One secret (`pum_sk_...`) that stays on the server; `new AccessToken({ apiSecret })`. Nothing goes to the page but the token |
| JWT payload `{ app_key, tpc, role_type, version, iat, exp }`, HS256 | `mint({ room, identity, name, metadata, ttl, grants })`, EdDSA, signed locally with a key derived from the secret |
| `tpc`, the session topic (up to 200 characters) | The room name (1 to 128 characters of `A-Z a-z 0-9 _ . : -`). `roomForTopic` keeps topics that fit and hashes the others to `zoom-<hash>` |
| `role_type: 1` (host) or `0` | `{"role":"host"}` in the metadata for the page to show, and a `host-` identity that `api/host.js` checks. The grants are the same for everyone |
| `user_identity` | `identity`: your id for the user, the same on every join |
| The `userName` argument of `client.join` | `name` in the token, shown to the others |
| `exp` (how long the signature is valid) | `ttl` (60 to 86400 seconds); it matters only when joining |
| `session_key`, the session password | Dropped: your token endpoint decides who may join, and a token is for one room |
| `geo_regions` | Dropped: a token without a region is for `global`, and purpleUMe places the room |
| `cloud_recording_option`, `cloud_recording_election` | Dropped: see the last table |

### The React app

| Zoom Video SDK (web) | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `ZoomVideo.createClient()`, `client.init(lang, 'Global')`, `client.join(topic, signature, userName, password)` | `<RoomProvider getToken options>`: mounting joins, unmounting leaves |
| `client.leave()` | `useRoom().disconnect()`, or unmount the provider |
| `client.getMediaStream()` | The hooks below; `useRoom().room` is the `Room` of `@purpleume/rtc` for the rest |
| `stream.startVideo()`, `stream.stopVideo()` | `useCamera()`: `start()`, `stop()`, `toggle()` |
| `stream.startAudio()`, `stream.muteAudio()`, `stream.unmuteAudio()` | `useMicrophone()`: `start()`, `setMuted()`, `toggle()`; `<RoomAudio />` plays the others |
| `stream.renderVideo(canvas, userId, w, h, x, y, quality)`, `stream.attachVideo(userId, quality)` | `<VideoTrack track>`: each track in its own `<video>`, laid out with CSS. `adaptiveStream: true` picks the layer from the element's size |
| `stream.startShareScreen(element)`, `stream.stopShareScreen()` | `useScreenShare()`: `toggle()` in a click handler. Screen share audio is not sent |
| `active-share-change`, `stream.startShareView(canvas, userId)` | `useTracks({ sources: ['screen'] })` and `<VideoTrack>` |
| `client.getAllUser()`, `user-added`, `user-removed`, `user-updated` | `useParticipants()`; `participantJoined` and `participantLeft` (with a `reason`) |
| `peer-video-state-change` | `camera` of each `ParticipantState`; `trackSubscribed`, `trackUnsubscribed`, `trackMuted` |
| `connection-change` (`Reconnecting`, `Closed`) | `useRoom().state` (`reconnecting`), and `onDisconnected(reason)` of the provider |
| `stream.switchCamera(deviceId)`, `getCameraList()` | `start({ deviceId })` of `useCamera()`, and `useMediaDevices('videoinput')` |
| Virtual background | Remove it from the device setup |

### Chat and commands

| Zoom Video SDK | purpleUMe |
| --- | --- |
| `client.getChatClient()`, `chat.sendToAll(text)` | `useMessages('chat')` and `send(payload)` |
| `chat.send(text, userId)` | `send(payload, { to: [identity] })` (up to 16 identities) |
| `chat-on-message` | `messages` of `useMessages`, or the `message` event |
| `message.sender` | `from.identity`, filled in by purpleUMe's servers; absent when your server sent it |
| `chat.getHistory()` | Messages are not stored: keep chat in your backend if latecomers should see it |
| `client.getCommandClient().send(cmd, userId)`, `command-channel-message` | Room messages on a topic of their own |
| A message from your backend | `client.rooms.sendMessage(room, { topic, payload, to })` |

### The host

| Zoom Video SDK | purpleUMe |
| --- | --- |
| `stream.muteAudio(userId)` from the host's client | The host's page asks `api/host.js`, which calls `client.participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. It holds until the room closes or your server lifts it |
| `stream.unmuteAudio(userId)` (asks the user) | `participants.mute` with `muted: false`; the user turns their microphone on themselves |
| `client.removeUser(userId)` | `client.participants.remove(room, identity)`, with `{ ban: true }` to keep them out until their tokens expire |
| `client.leave(true)`, which ended the session | `client.rooms.close(room)`: everyone leaves with the reason `room_closed` |
| `client.makeHost(userId)`, `makeManager(userId)` | Your server records the new role; that user joins again with a token from it |
| `stream.lockShare(true)` | Leave `screen` out of the `sources` grant of people who must not share |
| Cloud recording (`getRecordingClient()`) | A participant you run: [Go recorder](../go-recorder/) |
| Live streaming to RTMP | [Room to RTMP](../room-to-rtmp/) |
| Live transcription | A Go or Python participant that hears the room: [join from the server](https://purpleume.com/docs/join-from-server/) |
| Session webhooks (`session.started`, `session.user_joined`, ...) | `room.started`, `room.finished`, `participant.joined`, `participant.left` ([webhooks](https://purpleume.com/docs/webhooks/), [receiver example](../webhooks/)) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-zoom-sdk
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window, type the host passcode and join. Join the same topic from a private window without it. Send a chat line to **Everyone** and one to the host only, click **Share screen** in one window, and use the host's **Mute**, **Remove** or **End session for all**. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4402 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-zoom-sdk/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The payload, translated.** `zoomPayloadFor(topic, identity, host)` is what the Zoom version signed. `fromZoomSignature` turns it into the room, the identity, `{"role":"host"}` or `{"role":"participant"}` in the metadata, and the grants, and logs what it dropped.
2. **Topics and rooms.** A topic like `Weekly review` is not a room name, so `roomForTopic` makes `zoom-` and a hash of it. Everyone who types the same topic lands in the same room, and the page still shows the topic.
3. **No signature, no SDK key.** The answer is `{ token, identity, host, room, seat }`. The page joins with the token inside `RoomProvider`; the region in the token decides where the browser connects.
4. **Who is the host.** The host passcode stands in for your sign-in. A host's identity starts with `host-`, and the seat (an HMAC of the identity with the room) brings it back on a reconnect, so a page cannot make itself the host.
5. **Host actions on the server.** The host's page posts its seat, the action and the target to `/api/host`, which checks the seat and calls the REST API. A server mute shows on the muted person's page through `mutedByServer` of `useMicrophone()`, and their own **Unmute** does not lift it.
6. **Tracks, not a canvas.** Each camera and screen share is a `<VideoTrack>`. With `adaptiveStream: true` a small tile receives a lower layer, which is what the quality argument of `renderVideo` chose by hand.
7. **Chat on a topic.** Messages on `chat` replace the chat client; `to` replaces the user id of `chat.send`. Anyone with the message grant can send on any topic, so `decodeChat` checks the shape and lines are drawn as text.

## Before you go live

- **Your sign-in.** `/api/token` gives a token to anyone who opens the page, for any topic, within the request limit, and `HOST_PASSCODE` stands in for the host role. Put back the user check your signature endpoint had, and set the host from your user's role.
- **Who may host which session.** Here a host manages the session of their seat. If only the session's owner should, check that in `api/host.js`, and log who did what.
- **Running both.** A Zoom client and a purpleUMe client cannot see each other. Move whole sessions at a time (by topic or by release), then remove the SDK key and the Zoom packages.
- **Where people join from.** Rooms run in Fremont, California. If many users are far from there, measure with `listRegions` and `measureRtt` of `@purpleume/rtc` before you move them.
- **Large galleries.** Separate `<video>` elements are decoded one by one. Show the tiles that are on screen and let `adaptiveStream` lower the rest. Rooms hold 10 people on Free, 25 on Pro and 100 on Business.
- **Messages are not stored.** Keep chat in your backend if people who join later should see it.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong host passcode` | Use the value of `HOST_PASSCODE` (12 or more characters), or leave the field empty to join as a participant |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. A Zoom SDK key and secret do not work |
| `hosts only` | Join with the host passcode to use the host menu |
| `not in the session` | The person already left, or the session ended |
| `not in a purpleUMe token: ...` in the server log | Payload fields that belong to your server or to programs you run now; see the tables above |
| The message box stays on **Connecting the chat...** | Check that the provider's options have `messages: true` |
| `limit_exceeded` | The room is full for your plan (Free 10, Pro 25, Business 100) |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for Zoom's media ports do not apply |

## Test

```sh
npm test
```

runs the tests of `fromZoomSignature` (a participant, the host, topics that are hashed into room names, what is dropped, bad input), the token function (the translated payload, the host passcode, seats that keep their session and role, forged seats, the request limit, a missing secret), the host function with a fake REST client (mute, allow, remove, end, seats that are not a host's or not for this session, unknown actions, someone who left) and the chat (to everyone, to one person, names, bad payloads, text not HTML). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
