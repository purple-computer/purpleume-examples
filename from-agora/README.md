# Move a React app from Agora to purpleUMe

A Vite + React live stream as it looks after leaving the Agora Web SDK: hosts on a stage, an audience that watches, and audience members who become hosts and step back. On Agora that was a channel joined with an App ID, a numeric uid and a token from the App Certificate, and a client role switched with `setClientRole`. Here the channel is a room, the uid is kept inside a string identity, and the role is in the token's grants: a role change is a new token from your server and a new join. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-agora&project-name=from-agora&repository-name=from-agora&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a passcode for hosts. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`api/_agora.js`](api/_agora.js) | `roomForChannel` (channel names with spaces and punctuation as room names, reversible), `identityForUid` (`uid-1234567`), `ROLE_GRANTS` (host and audience) |
| [`api/token.js`](api/token.js) | `POST /api/token`: in place of `RtcTokenBuilder.buildTokenWithUid`; hosts need `HOST_PASSCODE`; the role goes in the grants and in the metadata |
| [`src/App.tsx`](src/App.tsx) | The join form, `switchRole` (the replacement of `setClientRole`) and the `RoomProvider` that joins again when the role changes |
| [`src/Stage.tsx`](src/Stage.tsx) | The stage from `useTracks`, publishing for hosts, **Become a host** and **Back to the audience**, who is on stage and who is watching |
| [`src/session.ts`](src/session.ts), [`src/roles.ts`](src/roles.ts) | The token requests (join, role change, reconnect) and the role read from a participant's metadata |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### Names and the token

| Agora | purpleUMe |
| --- | --- |
| App ID (in the page) and App Certificate (on the server) | One API key secret (`pum_sk_...`), on the server only. The page gets a token and nothing else |
| Channel name (up to 64 bytes, spaces and punctuation allowed) | Room name (1 to 128 of `A-Z a-z 0-9 _ . : -`): `roomForChannel('Friday Live!')` is `Friday_20Live_21` |
| uid, a 32-bit number; `0` lets Agora pick one | identity, a string you choose: `uid-1234567` keeps your numbers |
| `buildTokenWithUid(appId, cert, channel, uid, role, expire, expire)` | `new AccessToken({ apiSecret }).mint({ room, identity, name, metadata, ttl, grants })` |
| `RtcRole.PUBLISHER`, `RtcRole.SUBSCRIBER` | `grants: { publish: true, sources: ['camera', 'microphone'] }`, `grants: { publish: false }` |
| `token-privilege-will-expire`, then `renewToken`; at expiry the user leaves the channel | Expiry matters only when joining. `getToken` is called when a reconnect needs a fresh token |
| Modes `rtc` and `live` | One kind of room; the grants make a host or a viewer |

### The client

| `agora-rtc-sdk-ng` / `agora-rtc-react` | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `createClient({ mode, codec })`, `client.join(appId, channel, token, uid)` | `<RoomProvider getToken>`, or `Room.connect(token, { getToken })` |
| `useJoin`, `AgoraRTCProvider` | `RoomProvider` (joins on mount, leaves on unmount) |
| `client.setClientRole('host')` and `('audience')` | A token with the other grants for the same identity; give the provider a new `key` and it joins again |
| `createMicrophoneAndCameraTracks()`, `client.publish([...])`, `usePublish` | `useCamera().start()`, `useMicrophone().start()`, or `publishCamera()` and `publishMicrophone()` |
| `user-published`, then `client.subscribe(user, mediaType)` | Tracks arrive subscribed: `trackSubscribed`, `useTracks()`, `useParticipants()`. With `autoSubscribe: false`, `publication.subscribe()` |
| `user.videoTrack.play(element)`, `<RemoteUser>`, `<LocalVideoTrack>` | `track.attach()`, `<VideoTrack track>` |
| `useRemoteAudioTracks`, `audioTrack.play()` | `<RoomAudio />` plays everyone |
| `user-joined`, `user-left` (hosts only, in live mode) | `participantJoined`, `participantLeft` for everyone, the audience included |
| `localTrack.setEnabled(false)`, `setMuted(true)` | `useMicrophone().setMuted(true)` keeps it published; `useCamera().toggle()` unpublishes |
| `network-quality`, `getRTCStats()` | `connectionQuality` event, `room.getStats()`, `useRoomStats()` |
| `connection-state-change` | `useRoom().state`: `connecting`, `connected`, `reconnecting`, `disconnected` |
| `client.leave()` | Unmount the provider, or `useRoom().disconnect()` |
| Signaling (RTM) or data streams | `room.sendMessage(payload, { topic, to })` and `useMessages(topic)`, with the `message` grant ([messages](https://purpleume.com/docs/messages/)) |
| Extensions (video and audio processing) | Process the camera in your page and publish the result with `publishTrack(track, { source: 'camera' })` |

### Your server

| Agora | purpleUMe |
| --- | --- |
| Notification events: channel created and destroyed | `room.started`, `room.finished` (with the session's usage) |
| Broadcaster and audience joined and left, role changed | `participant.joined`, `participant.left` for both; a role change is a leave and a join. The role is in `participant.metadata` |
| Banning a user from a channel (RESTful API) | `client.participants.remove(room, identity, { ban: true })`, until that identity's tokens expire |
| Cloud Recording | A recorder participant you run in Go or Python: [Go recorder](../go-recorder/) |
| Media Gateway (streams in) | [WHIP](https://purpleume.com/docs/whip/) from OBS, FFmpeg or GStreamer |
| Media Push (streams out) | A Go participant, for example [WebRTC to HLS](../webrtc-to-hls/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-agora
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and join as **Host** with the passcode. Open it in a private window and join the same channel as **Audience**: the stage shows the host, and the status line counts who is on stage and who is watching. Type the passcode and click **Become a host**; both windows show two hosts. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite. The dev server's live reload uses port 4202 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-agora/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Channel to room.** `roomForChannel` keeps letters, digits, `.`, `:` and `-`, and writes every other byte as `_` and two hex digits (`_` itself too), so two channel names never share a room and `channelForRoom` gives the name back. If your channel names already fit, nothing changes.
2. **uid to identity.** The server picks a uid as Agora did for `0` and signs `uid-<number>` as the identity. In your app, use the uid you already keep for the user.
3. **Roles in the token.** An audience token has `publish: false`; a host token allows camera and microphone, and only with `HOST_PASSCODE`. The role is also written to the token's `metadata`, so every page can tell the stage from the audience: on purpleUMe the audience are participants too.
4. **Changing roles.** **Become a host** posts the passcode and the seat to `/api/token`. The answer is a host token for the same uid; `switchRole` puts it in a new session, the provider's `key` changes, and the page leaves and joins again as a host, then publishes. **Back to the audience** does the same with an audience token. The others see a leave and a join.
5. **No subscribe calls.** Hosts' tracks arrive subscribed. `useTracks({ sources: ['camera'] })` gives one tile per host camera, and `<RoomAudio />` plays the microphones.
6. **Expiry.** The token lives 10 minutes, to join. An Agora token that expired took the user out of the channel unless the page renewed it; here a stream goes on, and `getToken` supplies a fresh token for the same seat and role if a reconnect needs one.

## Before you go live

- **Who may host.** A passcode is a stand-in. In `api/token.js`, check who is signed in and whether they may host this channel, and take the uid from your user record.
- **Audience size.** Viewers are participants and count toward the room size of your plan (10 on Free, 25 on Pro, 100 on Business). Show a message for `limit_exceeded`, and size your streams before you move them.
- **The moment of the switch.** A role change takes a second or two while the page joins again. Show it in the UI, and keep chat or reactions in your own backend if they must survive the switch.
- **Running both.** An Agora client and a purpleUMe client cannot see each other. Move whole channels at a time, then remove the App Certificate from your servers.
- **Webhooks.** Create an endpoint in the dashboard, verify the signature on the raw body, de-duplicate on the event `id`, and map the events as in the table. The [webhook receiver example](../webhooks/) has the code.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong host passcode` | Type the `HOST_PASSCODE` of the server; without one set, nobody can host |
| `channel: too many special characters for a room name` | Each special character takes three characters of the 128; shorten the channel name |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. Agora App IDs and certificates do not work |
| `limit_exceeded` | The room is full for your plan, audience included |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for Agora's ports do not apply |

## Test

```sh
npm test
```

runs the tests of the Agora helpers (channel names to rooms and back, the 64-byte limit, uids, the grants of each role, the role in the metadata), of the token function (audience for anyone, host only with the passcode, a role change keeping the uid, the checks, no passcode set, the request limit, no secret) and of `session.ts` with a fake `fetch` (the role change request, `getToken` after the first token, the server's message). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [reconnection](https://purpleume.com/docs/reconnection/), [server SDKs](https://purpleume.com/docs/server-sdks/).
