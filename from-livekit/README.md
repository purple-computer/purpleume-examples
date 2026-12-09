# Move a React app from LiveKit to purpleUMe

A Vite + React meeting as it looks after leaving LiveKit: the same rooms, participants, tracks and grant-based tokens, with the grant names translated, the server URL gone, the LiveKit React components replaced by [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), and data packets moved to room messages. The token endpoint keeps the `VideoGrant` your LiveKit code built and translates it, so the rules of who may do what stay where they were. The tables below map each piece of the LiveKit API to what replaces it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-livekit&project-name=from-livekit&repository-name=from-livekit&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`api/_grants.js`](api/_grants.js) | `fromVideoGrant`: a LiveKit `VideoGrant` in, the room and purpleUMe grants out, and a list of what has no place in a purpleUMe token; `ttlSeconds` for LiveKit's `'10m'` |
| [`api/token.js`](api/token.js) | `POST /api/token`: the grant the app gave on LiveKit, translated and signed; no `serverUrl` in the answer |
| [`src/App.tsx`](src/App.tsx) | The join form, and `RoomProvider` in place of `<LiveKitRoom serverUrl token>` |
| [`src/Call.tsx`](src/Call.tsx) | The grid (screen shares from `useTracks`, cameras from `useParticipants`), the control bar |
| [`src/Chat.tsx`](src/Chat.tsx), [`src/chatPayload.ts`](src/chatPayload.ts) | The chat that used `useDataChannel` and `publishData`, on `useMessages('chat')` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### The token

| LiveKit | purpleUMe |
| --- | --- |
| `new AccessToken(apiKey, apiSecret, { identity, name, metadata, ttl })` | `new AccessToken({ apiSecret }).mint({ room, identity, name, metadata, ttl, grants })`: one secret (`pum_sk_...`), the key id is derived from it |
| `ttl: '10m'` | `ttl: 600` (seconds, 60 to 86400). Expiry matters only when joining |
| `roomJoin: true, room` | `room`: every token is for one room |
| `canPublish`, `canSubscribe` | `publish`, `subscribe` |
| `canPublishData` | `message` |
| `canPublishSources: ['camera', 'microphone', 'screen_share']` | `sources: ['camera', 'microphone', 'screen']`. Screen share audio is not sent, so `screen_share_audio` is dropped |
| `roomAdmin`, `roomCreate`, `roomList`, `roomRecord` | Your server, with the API key: [REST API](https://purpleume.com/docs/api/) or a [server SDK](https://purpleume.com/docs/server-sdks/) |
| `hidden`, `canUpdateOwnMetadata` | Dropped. Name and metadata are fixed in the token: mint a new one and join again to change them |
| `await at.toJwt()` (HS256) | `mint` returns the JWT at once (EdDSA, signed locally with a key derived from the secret) |
| `LIVEKIT_URL` sent to the browser | Nothing: the region in the token decides where the browser connects |

### The React app

| `@livekit/components-react` / `livekit-client` | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `<LiveKitRoom serverUrl token connect video audio>` | `<RoomProvider getToken options>`; publish the camera and microphone once `useRoom().state` is `connected` |
| `<RoomAudioRenderer />`, `<StartAudio />` | `<RoomAudio />`, `usePlaybackBlocked()` |
| `useTracks([...sources])`, `<VideoTrack trackRef>` | `useTracks({ sources })`, `<VideoTrack track>` |
| `useParticipants()`, `useLocalParticipant()` | `useParticipants()`, `useLocalParticipant()` |
| `useConnectionState()` | `useRoom().state` |
| `setCameraEnabled`, `setMicrophoneEnabled`, `setScreenShareEnabled` | `useCamera()`, `useMicrophone()`, `useScreenShare()`: `toggle()`, `start()`, `stop()`, `setMuted()` |
| `<GridLayout>`, `<ParticipantTile>`, `<ControlBar>`, `<PreJoin>` | Your own components; [`src/Call.tsx`](src/Call.tsx) is one |
| Room option `adaptiveStream` | Connect option `adaptiveStream`, same name ([simulcast](https://purpleume.com/docs/simulcast/)) |
| `RoomEvent.ParticipantConnected`, `ParticipantDisconnected` | `participantJoined`, `participantLeft` (with a `reason`) |
| `RoomEvent.TrackSubscribed`, `TrackUnsubscribed` | `trackSubscribed`, `trackUnsubscribed` |
| `RoomEvent.TrackMuted`, `TrackUnmuted` | `trackMuted` with `muted: true` or `false` |
| `RoomEvent.Reconnecting`, `Reconnected`, `Disconnected` | `reconnecting`, `reconnected`, `disconnected` |
| `useRoomContext()` for everything else | `useRoom().room` (the `Room` of `@purpleume/rtc`), and `useRoomEvent(name, handler)` |

### Data

| LiveKit | purpleUMe |
| --- | --- |
| `publishData(bytes, { reliable: true, topic })` | `room.sendMessage(string, { topic })`, or `send` of `useMessages(topic)` |
| `destinationIdentities: [...]` | `to: [...]` (up to 16 identities) |
| `RoomEvent.DataReceived`, `useDataChannel(topic)` | The `message` event, `useMessages(topic)` |
| `participant` of the data packet | `from`, filled in by purpleUMe's servers; absent when your server sent it |
| `reliable: false` (lossy) | One kind: while messages are connected, the messages of one sender arrive in order, each once |
| Text streams, byte streams | Payloads of up to 4096 bytes; files go to your storage and a link goes in a message |
| `RoomServiceClient.sendData` | `client.rooms.sendMessage(room, { topic, payload, to })` |

### Your server

| LiveKit | purpleUMe |
| --- | --- |
| `createRoom` (empty timeout, max participants) | Nothing to create: a room starts with its first participant and ends with the last. Room size comes from your plan |
| `listRooms`, `deleteRoom` | `client.rooms.list`, `client.rooms.close` |
| `listParticipants`, `removeParticipant` | `client.participants.list`, `client.participants.remove` (with `ban: true` to keep the identity out until its tokens expire) |
| `mutePublishedTrack(room, identity, trackSid, true)` | `client.participants.mute(room, identity, { muted: true, sources: ['microphone'] })`: by source, and it holds until the room closes or your server lifts it |
| `updateParticipant` (permissions, metadata) | Mint a token with the new grants or metadata; the page joins again with it |
| `WebhookReceiver.receive(body, authorization)` | `verifyWebhookRequest(rawBody, headers, PURPLEUME_WEBHOOK_SECRET)` ([webhooks](https://purpleume.com/docs/webhooks/)) |
| `room_started`, `room_finished`, `participant_joined`, `participant_left`, `track_published`, `track_unpublished` | `room.started`, `room.finished` (with the session's usage), `participant.joined`, `participant.left`, `track.published`, `track.unpublished` |
| Egress (room composite, track, HLS) | A participant you run: [Go recorder](../go-recorder/), [WebRTC to HLS](../webrtc-to-hls/) |
| Ingress | [WHIP](https://purpleume.com/docs/whip/) from OBS, FFmpeg or GStreamer; RTMP sources go through FFmpeg to WHIP |
| Agents | A Go or Python participant: [join from the server](https://purpleume.com/docs/join-from-server/), [Python voice agent](../python-voice-agent/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-livekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. Write in the chat, click **Share screen** in one window and watch the other. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite. The dev server's live reload uses port 4200 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-livekit/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The grant, translated.** `videoGrantFor(room)` is the grant the LiveKit version gave everyone. `fromVideoGrant` turns it into `{ publish, subscribe, message, sources }` and the room, and logs what it had to drop (admin grants belong to your server now). Fields LiveKit leaves out are allowed on both platforms; the translation writes them out so the token is readable.
2. **No server URL.** The answer is `{ token, identity, seat }`. `Room.connect`, inside `RoomProvider`, reads the region from the token, measures the region's edges and joins the closest. Remove `LIVEKIT_URL` from your environment and from the page.
3. **A seat for reconnects.** The SDK calls `getToken` when a reconnect needs a fresh token. The seat is an HMAC of the identity with the room, made by this server, so the new token is for the same identity and no page can take another's.
4. **The grid.** LiveKit's `useTracks` with a camera placeholder becomes two lists: screen shares from `useTracks({ sources: ['screen'] })`, and one tile per person from `useParticipants()`, with the camera or the name.
5. **Data on topics.** The chat keeps its topic name, `chat`. The payload is a string, so the `TextEncoder` and `TextDecoder` go away. Anyone with the message grant can send on any topic, so `decodeChat` checks the shape and lines are drawn as text.
6. **Reconnecting.** Both SDKs reconnect by themselves. Here `useRoom().state` is `reconnecting` meanwhile and the status line says so.

## Before you go live

- **Your sign-in.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Put back the check your LiveKit endpoint had: who is signed in, may they enter this room, and use their user id as the identity.
- **Grants that varied.** If your LiveKit code gave hosts and guests different grants, keep that code and pass each result through `fromVideoGrant`. Check the `dropped` list in your logs once, then move admin work to server routes that call the REST API.
- **Running both.** A LiveKit client and a purpleUMe client cannot see each other. Move whole rooms at a time (by room name or by release), then turn off the LiveKit project.
- **Webhooks.** Create an endpoint in the dashboard, verify the signature on the raw body with `PURPLEUME_WEBHOOK_SECRET`, de-duplicate on the event `id`, and rename the events as in the table. The [webhook receiver example](../webhooks/) has the code.
- **Messages are not stored.** Keep chat in your backend if people who join later should see it.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. A LiveKit key and secret do not work |
| `forbidden` when publishing | The grants do not allow that source; check what `fromVideoGrant` returned |
| `not in a purpleUMe token: ...` in the server log | Grant fields that belong to your server now; see the table above |
| The message box stays on **Connecting the chat...** | Check that the provider's options have `messages: true` |
| `limit_exceeded` | The room is full for your plan |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for LiveKit's ports do not apply |

## Test

```sh
npm test
```

runs the tests of `fromVideoGrant` (every grant field, defaults, a viewer, the `TrackSource` numbers, an empty source list, what is dropped, a grant without a room), `ttlSeconds`, the token function (the translated grants, no server URL, seats, the request limit) and the chat (the topic, names, your server's notices, bad payloads, text not HTML, a refused send). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
