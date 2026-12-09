# Move a React call from PeerJS or simple-peer to purpleUMe

A Vite + React call screen as it looks after leaving a peer-to-peer mesh: one room per call instead of one `RTCPeerConnection` per other person, a token from your server instead of peer ids and a signaling relay, and the chat, typing notices and one-to-one nudges that went over `RTCDataChannel` now on room message topics. The tables below map each piece of the old code to what replaces it. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-p2p&project-name=from-p2p&repository-name=from-p2p&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/useWire.ts`](src/useWire.ts) | Everything the data channels did: `useMessages` once per topic, chat to everyone, throttled typing notices, a wave to one identity with `to` |
| [`src/wire.ts`](src/wire.ts) | The topics, the chat payload and its check, the typing throttle |
| [`src/Call.tsx`](src/Call.tsx) | The tiles from `useParticipants`, publishing once with `useCamera` and `useMicrophone`, a **Wave** button per person, the chat |
| [`src/App.tsx`](src/App.tsx) | The join form, and `RoomProvider` with `options={{ messages: true }}` in place of `new Peer()` |
| [`api/token.js`](api/token.js) | `POST /api/token`: what the signaling server did before the call, now one signed token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

| In the mesh (PeerJS / simple-peer) | With purpleUMe |
| --- | --- |
| A peer id from the PeerJS server, or one you make up | The participant's `identity`, chosen by your server and signed into the token |
| `new Peer(id)` and `peer.call(otherId, stream)` for every other person; `new SimplePeer({ initiator })` per pair | One `RoomProvider` (or `Room.connect`) per call; everyone with a token for the same room name is in it |
| Relaying offers, answers and ICE candidates through your signaling server | Nothing: the SDK talks to purpleUMe itself. Your server only answers `POST /api/token` |
| A `MediaStream` from `call.on('stream')` or `peer.on('stream')` | Subscribed tracks: `useParticipants()` gives each person's `camera` and `microphone`, `<VideoTrack>` and `<RoomAudio>` play them |
| Each browser uploading its video once per other person | Each browser uploading once; simulcast sends a few layers and each viewer gets the one its bandwidth allows |
| `conn.send({ type: 'chat', text })` on every `DataConnection` | `send(payload)` of `useMessages('chat')`: one call reaches everyone |
| `conns[peerId].send(...)` to one person | `send(payload, { to: [identity] })` |
| ICE restarts and renegotiation when a connection drops | The SDK reconnects and calls `getToken` for a fresh token |
| Your own STUN and TURN servers | Not needed for calls; purpleUMe provides them |

Things that stay: your sign-in, your user ids, your lobby or presence features, and the screens around the call.

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-p2p
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, and join the same call from both. Type in one window: the other shows **... is typing** and then the line. Click **Wave** on a tile: only that person's window lights your tile. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-p2p/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The token replaces the handshake.** The page posts the call name and a display name to `/api/token`. The server picks the identity (`user-...`), signs a token for that room with `publish`, `subscribe`, the camera and microphone sources, and `message: true`, and returns it with a seat: an HMAC of the identity, so a reconnect gets a token for the same identity and no page can take another's.
2. **One connection.** Mounting `RoomProvider` joins the room; unmounting it leaves. `Call.tsx` starts the camera and the microphone once, after the room is connected. Everybody else's tracks arrive by themselves; there is no per-person connection to open, watch or close.
3. **Topics instead of an envelope.** The old app sent `{ type, ... }` on every data channel and switched on `type`. `useWire` calls `useMessages` once per kind: `chat`, `typing` and `wave`. Each hook keeps what arrived on its topic and sends on it.
4. **To one person.** A wave is `send('1', { to: [identity] })`: purpleUMe delivers it to that participant only, where the old code looked up one `DataConnection`.
5. **Checking what arrives.** Anyone whose token has the message grant can send any topic, so `decodeChat` drops payloads that are not `{"text": ...}` of the right length, and lines are rendered as React children, never as HTML. A line without `from` came from your server through the REST API and is shown as a notice.
6. **Reconnecting.** When the network drops, the SDK reconnects by itself and asks `getToken` for a new token for the same seat. The ICE restart code of the mesh has no counterpart here.

## Before you go live

- **Messages are not stored.** Data channel messages were not either, but a mesh app often replayed recent chat from one peer to a newcomer. Keep chat in your backend if people who join later should see it, and load it when the call opens.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any call name, within the request limit. Check your sign-in there, decide whether this user may enter this call, and use the user id you gave PeerJS as the identity.
- **Room size.** A mesh slowed down by itself at four or five people; a room holds up to the limit of your plan (10 on Free, 25 on Pro, 100 on Business). Decide the size of your calls and show a message for `limit_exceeded`.
- **Files over data channels.** If the old app sent files peer to peer, upload them to your own storage and send a link as a message: a payload is at most 4096 bytes and a room takes 100 messages a second.
- **Switching over.** A browser on the mesh and a browser on purpleUMe cannot see each other. Move a whole call at a time (by call id or by release), then stop the signaling relay and your TURN server.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The message box stays on **Connecting the chat...** | Check that `RoomProvider` has `options={{ messages: true }}`, and that a firewall does not block the connection |
| `Not sent: rate_limited` | Too many messages in a short time; typing notices are throttled for this reason |
| `limit_exceeded` | The room is full for your plan |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for your own TURN server do not apply any more |

## Test

```sh
npm test
```

runs the tests of the token function (the grants, seats, the request limit), of `wire.ts` (one topic per kind, the chat payload and its check, the typing throttle) and of `useWire` with a fake `useMessages` (chat to everyone, a wave to one identity, typing once per interval, dropping bad payloads, who is typing and who waved). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [reconnection](https://purpleume.com/docs/reconnection/).
