# Move a React app from your own mediasoup SFU to purpleUMe

A Vite + React meeting as it looks after leaving a self-hosted mediasoup SFU: no workers, routers, transports or signaling WebSocket to run, and no producer and consumer bookkeeping in the page. The rules your signaling server enforced on each peer (which room, may it produce and which sources, does it consume, may it use data channels) are kept and translated into the grants of a purpleUMe token. The call screen is drawn from [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), the `chat` data channel becomes room messages on the `chat` topic, and the host's actions that paused or closed another peer's producers on your SFU go through your server to the REST API. The tables below map each piece of mediasoup to what replaces it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-mediasoup&project-name=from-mediasoup&repository-name=from-mediasoup&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret, and the passcode that makes someone the host. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`api/_mediasoup.js`](api/_mediasoup.js) | `fromMediasoupPeer`: what your signaling server allowed a peer (room, producer sources, consume, data channels) in, the room and purpleUMe grants out, and a list of what a token cannot say |
| [`api/token.js`](api/token.js) | `POST /api/token`: one token in place of the join handshake, the router's RTP capabilities and two sets of transport parameters |
| [`api/host.js`](api/host.js) | `POST /api/host`: the host's Pause mic, Pause webcam, Resume and Close peer, checked against the host's seat and done with `participants.mute` and `participants.remove` |
| [`src/App.tsx`](src/App.tsx) | The join form (with **Watch only** and the host passcode), and `RoomProvider` in place of the `Device`, the protoo connection and the two transports |
| [`src/Call.tsx`](src/Call.tsx) | The grid from `useParticipants` and `useTracks` in place of your store of producers and consumers, the controls, the host menu |
| [`src/Chat.tsx`](src/Chat.tsx), [`src/chatPayload.ts`](src/chatPayload.ts) | The chat that went over a `chat` data producer, on `useMessages('chat')` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### The servers you run

| mediasoup | purpleUMe |
| --- | --- |
| Worker processes (`mediasoup.createWorker()`), one per CPU core, and their restarts | Nothing to run |
| `worker.createRouter({ mediaCodecs })` per room, and closing it when the room empties | Nothing to create: the room named in the token starts with the first participant and ends with the last |
| Piping routers across workers or hosts (`pipeToRouter`) for large rooms | Room size comes from your plan (Free 10, Pro 25, Business 100) |
| `listenInfos` with your public IP, an open UDP port range, and a TURN server | Nothing: purpleUMe's edges and TURN. Clients fall back to TCP and TURN by themselves |
| The signaling server (protoo or Socket.IO) and its WebSocket | Your token endpoint, one HTTP request |
| Choosing where to run the SFU | A token without a region is for `global`: `Room.connect` measures the region's edges and joins the closest |

### The join handshake

| mediasoup | purpleUMe |
| --- | --- |
| `getRouterRtpCapabilities`, `device.load({ routerRtpCapabilities })` | Nothing: codecs are negotiated inside `Room.connect` |
| `join` with `displayName`, `device`, `rtpCapabilities` | `mint({ room, identity, name, ttl, grants })` on your server; the page passes the token to `RoomProvider` |
| `peerId` | `identity`: your id for the user, the same on every join |
| `createWebRtcTransport` twice, `device.createSendTransport`, `createRecvTransport`, the `connect` and `produce` handlers, `connectWebRtcTransport` | `Room.connect`, inside `RoomProvider` |
| Your server's checks on each `produce` request | `grants.sources`: `mic`, `webcam` and `screen` become `microphone`, `camera` and `screen`; `publish` is true when any is allowed |
| A peer that never created a receive transport | `subscribe: false` |
| `enableSctp` and your checks on `produceData` | `message`: without it a peer still receives messages but cannot send |
| `forceTcp`, a preferred codec | Dropped (logged by `fromMediasoupPeer`) |
| `restartIce()` on `connectionstatechange` | The SDK reconnects by itself and calls `getToken` for a fresh token; `useRoom().state` is `reconnecting` meanwhile |

### The React app

| mediasoup-client and your own state | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `sendTransport.produce({ track, encodings, codecOptions, appData: { source: 'webcam' } })` | `useCamera()`: `start()`, `stop()`, `toggle()`. Simulcast is on for the camera; no `encodings` to write |
| `produce({ track, appData: { source: 'mic' } })`, `producer.pause()`, `producer.resume()` | `useMicrophone()`: `start()`, `setMuted()`, `toggle()` |
| `getDisplayMedia()` and `produce({ appData: { source: 'screen' } })` | `useScreenShare()`: `toggle()` in a click handler. Screen share audio is not sent |
| `newConsumer` from your server, `recvTransport.consume({ id, producerId, kind, rtpParameters })`, `resumeConsumer` | `trackSubscribed`; the hooks give you `ParticipantState.camera`, `microphone`, `screen` |
| `new MediaStream([consumer.track])` on a `<video>` or `<audio>` | `<VideoTrack track>`, `<RoomAudio />` |
| `newPeer`, `peerClosed` | `useParticipants()`; `participantJoined` and `participantLeft` (with a `reason`) |
| `consumerPaused`, `consumerResumed`, `consumerClosed` | `trackMuted` (with `muted`), `trackUnsubscribed`; `muted` of each `TrackState` |
| `consumer.setPreferredLayers({ spatialLayer, temporalLayer })` | `adaptiveStream: true` picks the layer from the element's size; `publication.setQuality()` to choose yourself ([simulcast](https://purpleume.com/docs/simulcast/)) |
| `consumerLayersChanged`, `consumerScore`, `getTransportStats` | `connectionQuality` events and `useRoomStats()` / `room.getStats()` |
| `activeSpeaker` from an `ActiveSpeakerObserver` | Each page measures its own microphone and says so in a room message: [active speaker recipe](../recipe-active-speaker-react/) |
| A store of peers, producers and consumers, closed in order on unmount | The room keeps it; unmounting `RoomProvider` leaves and stops what it captured |

### Data channels

| mediasoup | purpleUMe |
| --- | --- |
| `sendTransport.produceData({ label: 'chat' })`, `dataProducer.send(text)` | `useMessages('chat')` and `send(payload)`, or `room.sendMessage(payload, { topic: 'chat' })` |
| One `DataConsumer` per other peer, `newDataConsumer`, `dataConsumer.on('message')` | `messages` of `useMessages`, or the `message` event: one subscription for the whole room |
| The sender from `dataConsumer.appData.peerId` | `from.identity`, filled in by purpleUMe's servers; absent when your server sent it |
| `ordered: false`, `maxRetransmits` | One kind: the messages of one sender arrive in order, each once, while messages are connected |
| Binary messages, large payloads | Strings of up to 4096 bytes; files go to your storage and a link goes in a message |
| A `DirectTransport` data producer on your server | `client.rooms.sendMessage(room, { topic, payload, to })` |

### Your server

| mediasoup | purpleUMe |
| --- | --- |
| `producer.pause()` on the server and a `producerPaused` notification | `client.participants.mute(room, identity, { muted: true, sources })`: by source, and it holds until the room closes or your server lifts it |
| `producer.resume()` | `participants.mute` with `muted: false` |
| Closing a peer's transports and its WebSocket | `client.participants.remove(room, identity)`, with `{ ban: true }` to keep the identity out until its tokens expire |
| `router.close()` | `client.rooms.close(room)` |
| `transport.on('close')`, `router.observer` hooks for your logs | Webhooks: `room.started`, `room.finished`, `participant.joined`, `participant.left`, `track.published`, `track.unpublished` ([webhooks](https://purpleume.com/docs/webhooks/), [receiver example](../webhooks/)) |
| A `PlainTransport` to FFmpeg or GStreamer for recording | A participant you run: [Go recorder](../go-recorder/) |
| A `PlainTransport` into the room from FFmpeg (ingest) | [WHIP](https://purpleume.com/docs/whip/) from OBS, FFmpeg or GStreamer |
| Audio processing or AI on a `DirectTransport` consumer | A Go or Python participant: [join from the server](https://purpleume.com/docs/join-from-server/), [Python voice agent](../python-voice-agent/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-mediasoup
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window, type the host passcode and join. Join the same room from a private window without it. Write in the chat, click **Share screen** in one window and watch the other, and use the host's **Pause mic**, **Resume** and **Close peer**. Join from a third window with **Watch only** ticked: it sees and hears everyone and sends nothing. Use headphones or mute the speakers, or the windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4401 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-mediasoup/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The peer's rights, translated.** `peerFor(room, identity)` is what the mediasoup version allowed: peers and hosts produce `mic`, `webcam` and `screen`, viewers produce nothing, everyone consumes and uses the `chat` data channel. `fromMediasoupPeer` turns that into `{ publish, subscribe, sources, message }` and the room, and logs what it dropped.
2. **One request instead of a handshake.** The answer is `{ token, identity, seat }`. `Room.connect`, inside `RoomProvider`, reads the region from the token, joins the closest edge, and negotiates codecs and transports itself.
3. **A seat for reconnects.** The SDK calls `getToken` when a reconnect needs a fresh token. The seat is an HMAC of the identity with the room, made by this server. The identity starts with `peer-`, `viewer-` or `host-`, so a viewer's seat never comes back with producing grants, and only a host's seat passes `api/host.js`.
4. **No producer and consumer store.** `useParticipants()` gives one entry per person with their `camera`, `microphone` and `screen` tracks, and `useTracks({ sources: ['screen'] })` the screen shares. Each `<VideoTrack>` attaches its track and detaches it on unmount, so the cleanup code goes away.
5. **Layers.** The camera is sent as simulcast. With `adaptiveStream: true`, a small or hidden tile receives a lower layer, which replaces `setPreferredLayers` calls.
6. **Data on topics.** The `chat` label becomes the `chat` topic. Anyone with the message grant can send on any topic, so `decodeChat` checks the shape and lines are drawn as text.
7. **Host actions on the server.** The host's page posts its seat, the action and the target to `/api/host`, which calls `participants.mute` or `participants.remove`. The paused peer's page shows it through `mutedByServer` of `useMicrophone()` and `useCamera()`, and their own **Unmute** does not lift it.

## Before you go live

- **Your sign-in.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit, and `HOST_PASSCODE` stands in for the host role. Put back the check your signaling server did on `join`, and use your user id as the identity.
- **Grants that varied.** If your server allowed some peers only some sources, keep that code in `peerFor` and pass each result through `fromMediasoupPeer`. Check the `dropped` list in your logs once.
- **Running both.** A mediasoup client and a purpleUMe client cannot see each other. Move whole rooms at a time (by room id or behind a flag per room), compare quality with `room.getStats()` and the [network test](https://purpleume.com/network-test/), then stop the workers and close the UDP port range.
- **Room ids.** Keep your mediasoup room ids as room names where they fit (`A-Z a-z 0-9 _ . : -`, up to 128 characters), so links and logs keep working.
- **Where people join from.** Your SFU ran where you put it. Rooms now run in Fremont, California: measure with `listRegions` and `measureRtt` of `@purpleume/rtc` from where your users are before you switch everyone.
- **Messages are not stored.** Keep chat in your backend if people who join later should see it.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong host passcode` | Use the value of `HOST_PASSCODE` (12 or more characters), or leave the field empty to join as a peer |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked |
| `forbidden` when publishing | The grants do not allow that source; check what `fromMediasoupPeer` returned |
| `hosts only` | Join with the host passcode to use the host menu |
| `not in a purpleUMe token: ...` in the server log | Transport or codec choices of your old server; see the tables above |
| The message box stays on **Connecting the chat...** | Check that the provider's options have `messages: true` |
| `limit_exceeded` | The room is full for your plan (Free 10, Pro 25, Business 100) |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for your SFU's UDP ports do not apply |

## Test

```sh
npm test
```

runs the tests of `fromMediasoupPeer` (a full peer, a viewer, defaults, a producer-only peer, dropped transport and codec choices, bad input), the token function (one token, the viewer's grants, the host passcode, seats that keep their room and kind, forged seats, the request limit, a missing secret), the host function with a fake REST client (pause by source, resume, close a peer, seats that are not a host's or not for this room, unknown actions, a peer who left) and the chat. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [simulcast](https://purpleume.com/docs/simulcast/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
