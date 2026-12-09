# Move a React app from the Amazon Chime SDK to purpleUMe

A Vite + React meeting as it looks after leaving the Amazon Chime SDK. The join handler that called `CreateMeeting` and `CreateAttendee` with AWS credentials now signs one purpleUMe token locally, and the attendee capabilities it chose are translated into grants, so the rules of who may send what stay where they were. In the browser, the meeting session and the video tile observer give way to [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), real-time data messages move to room messages, and the EventBridge meeting events become signed webhooks. The tables below map each piece of the Chime API to what replaces it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-chime&project-name=from-chime&repository-name=from-chime&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and the files in `api/` run as functions. Add `PURPLEUME_WEBHOOK_SECRET` later if you use the webhook function.

| File | What it does |
| --- | --- |
| [`api/_capabilities.js`](api/_capabilities.js) | `fromChimeAttendee`: the meeting id and the attendee's `Capabilities` in, the room and purpleUMe grants out, and a list of what a token cannot say |
| [`api/token.js`](api/token.js) | `POST /api/token`: the attendee the app created on Chime, translated and signed; one token in place of the `Meeting` and `Attendee` objects |
| [`api/webhooks.js`](api/webhooks.js), [`api/_events.js`](api/_events.js) | `POST /api/webhooks`: verifies the signature on the raw body and hands your old EventBridge handler a `detail` in the Chime shape (`chime:AttendeeJoined` and so on) |
| [`src/App.tsx`](src/App.tsx) | The join form (with **Watch only**), and `RoomProvider` in place of `MeetingProvider` and `meetingManager.join` |
| [`src/Call.tsx`](src/Call.tsx) | The grid (screen shares from `useTracks`, people from `useParticipants`) in place of the video tile grid, and the control bar |
| [`src/Chat.tsx`](src/Chat.tsx), [`src/chatPayload.ts`](src/chatPayload.ts) | The chat that used `realtimeSendDataMessage`, on `useMessages('chat')` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### The join handler

| Amazon Chime SDK | purpleUMe |
| --- | --- |
| AWS credentials and an IAM policy allowing the Chime calls | One secret (`pum_sk_...`) in your secrets store; `new AccessToken({ apiSecret })` |
| `CreateMeeting({ ClientRequestToken, ExternalMeetingId, MediaRegion })` | Nothing to create: the room named in the token starts when the first person joins and ends with the last |
| `ExternalMeetingId` | The room name (1 to 128 characters of `A-Z a-z 0-9 _ . : -`) |
| `MediaRegion` | Left out: a token without a region is for `global`, and purpleUMe places the room |
| `CreateAttendee({ MeetingId, ExternalUserId })` | `mint({ room, identity, name, ttl, grants })`, signed locally, no request. `name` is shown to the others |
| `Capabilities: { Audio, Video, Content }` | `grants.sources`: `Send` or `SendReceive` adds `microphone`, `camera` or `screen`; `publish` is true when any is sent |
| Receiving per kind (`Receive` for audio only) | `subscribe` covers every kind: leave the tracks you do not want unattached |
| The `Meeting` and `Attendee` objects sent to the browser | One token. `Room.connect` finds the region and the closest edge from it |
| `DeleteAttendee` | `client.participants.remove(room, identity)`, with `{ ban: true }` to keep the identity out until its tokens expire |
| `UpdateAttendeeCapabilities` | `client.participants.mute(room, identity, { muted: true, sources })` stops forwarding while they stay; for new grants, mint a token and join again |
| `DeleteMeeting` | `client.rooms.close(room)` |

### The React app

| `amazon-chime-sdk-component-library-react` / `amazon-chime-sdk-js` | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `<MeetingProvider>`, `meetingManager.join(new MeetingSessionConfiguration(Meeting, Attendee))`, `meetingManager.start()` | `<RoomProvider getToken options>`: mounting joins, unmounting leaves |
| `meetingManager.leave()`, `audioVideo.stop()` | `useRoom().disconnect()`, or unmount the provider |
| `audioVideo.bindAudioElement(element)` | `<RoomAudio />`, and `usePlaybackBlocked()` when the browser holds the sound back |
| `<VideoTileGrid />`, `useRemoteVideoTileState()`, `<RemoteVideo tileId>`, `<LocalVideo />` | `useParticipants()` and `<VideoTrack track>`: no tile ids, each track attaches to its own `<video>` |
| `videoTileDidUpdate`, `videoTileWasRemoved`, `bindVideoElement(tileId, element)` | `trackSubscribed`, `trackUnsubscribed` and `track.attach(element)` in `@purpleume/rtc`; the hooks do this for you |
| `<ContentShare />`, the `#content` attendee | `useTracks({ sources: ['screen'] })`: a screen share is one more track of the same participant |
| `useLocalVideo().toggleVideo()`, `startLocalVideoTile()` | `useCamera()`: `toggle()`, `start()`, `stop()` |
| `useToggleLocalMute()`, `realtimeMuteLocalAudio()` | `useMicrophone()`: `toggle()`, `setMuted()` |
| `useContentShareControls()`, `startContentShareFromScreenCapture()` | `useScreenShare()`. Screen share audio is not sent |
| `useRosterState()`, `realtimeSubscribeToAttendeeIdPresence` | `useParticipants()`, and `participantJoined` and `participantLeft` (with a `reason`) |
| `useAttendeeStatus(attendeeId)` (muted, video on) | `microphone.muted` and `camera` of each `ParticipantState` |
| `startAudioInput(device)`, `startVideoInput(device)` | `start({ deviceId })` of `useMicrophone()` and `useCamera()`; `useMediaDevices(kind)` lists the devices |
| Voice Focus, background blur and replacement processors | Remove them from the device setup; the microphone keeps the browser's echo cancellation and noise suppression |
| `connectionDidBecomePoor`, the reconnecting observer | `useRoom().state` (`reconnecting`), and `connectionQuality` events |

### Data

| Amazon Chime SDK | purpleUMe |
| --- | --- |
| `realtimeSendDataMessage(topic, data, lifetimeMs)` | `room.sendMessage(string, { topic, to })`, or `send` of `useMessages(topic)` |
| `realtimeSubscribeToReceiveDataMessage(topic, handler)` | The `message` event, or `useMessages(topic)` |
| `senderAttendeeId`, `senderExternalUserId` | `from.identity`, filled in by purpleUMe's servers; absent when your server sent it |
| `lifetimeMs` (kept for late joiners) | Messages are not kept: send the state a newcomer needs when they arrive, or keep it on your server |
| Everyone in the meeting receives | Everyone, or up to 16 identities with `to` |
| A message from your backend | `client.rooms.sendMessage(room, { topic, payload, to })` |

### Your server

| Amazon Chime SDK | purpleUMe |
| --- | --- |
| EventBridge rule on "Chime Meeting State Change" | A webhook endpoint in the dashboard; `verifyWebhookRequest(rawBody, headers, PURPLEUME_WEBHOOK_SECRET)` ([webhooks](https://purpleume.com/docs/webhooks/)) |
| `chime:MeetingStarted`, `chime:MeetingEnded` | `room.started`, `room.finished` (with the session's usage) |
| `chime:AttendeeJoined`, `chime:AttendeeLeft`, `chime:AttendeeDropped` | `participant.joined`, `participant.left` with `reason` (`timeout` is the dropped connection) |
| `chime:AttendeeVideoStarted`, `chime:AttendeeContentJoined` and their ends | `track.published` and `track.unpublished` with `source` `camera` or `screen` |
| Media capture pipelines | A participant you run: [Go recorder](../go-recorder/) |
| Media live connector (RTMP out) | [Room to RTMP](../room-to-rtmp/) |
| Amazon Transcribe through the meeting | A Go or Python participant that hears the room: [join from the server](https://purpleume.com/docs/join-from-server/), [Python voice agent](../python-voice-agent/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-chime
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same meeting from both. Write in the chat, click **Share screen** in one window and watch the other. Join from a third window with **Watch only** ticked: it sees and hears everyone and sends nothing. Use headphones or mute the speakers, or the windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4391 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-chime/render.yaml`. Render asks for `PURPLEUME_API_SECRET` (and `PURPLEUME_WEBHOOK_SECRET`, which you can leave empty), builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The attendee, translated.** `attendeeFor(meeting, viewer)` is what the Chime version passed: the meeting by your own id, and `SendReceive` for everyone or `Receive` for viewers. `fromChimeAttendee` turns it into `{ publish, subscribe, sources, message }` and the room, and logs what it had to change.
2. **Nothing to create, nothing to clean up.** A Chime meeting existed from `CreateMeeting` until it was deleted or ended. A purpleUMe room exists while someone is in it, so the handler keeps no meeting ids and no cleanup job.
3. **No AWS call in the request.** `mint` signs the token with a key derived from the secret. The join handler answers without a network request, and the IAM permissions for Chime can go once traffic has moved.
4. **A seat for reconnects.** The SDK calls `getToken` when a reconnect needs a fresh token. The seat is an HMAC of the identity with the meeting, made by this server; the identity starts with `user-` or `viewer-`, so a viewer's seat never comes back with sending grants.
5. **Tracks, not tiles.** Chime gave each video a tile id and you bound it to an element. Here each participant's camera is a track in `useParticipants()`, and `<VideoTrack>` attaches it. With `adaptiveStream: true`, small or hidden video is received at a lower layer, so you choose how many to show.
6. **Data on topics.** The chat keeps its topic name, `chat`. Anyone with the message grant can send on any topic, so `decodeChat` checks the shape and lines are drawn as text.
7. **Meeting events.** `api/webhooks.js` verifies the signature, drops repeated deliveries by event id, and calls `onMeetingEvent` with a `detail` that has the old `eventType`, `externalMeetingId` and `externalUserId`, so the handler you wrote for EventBridge can stay while you move.

## Webhooks

The meeting works without them.

1. Deploy the app, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks`, and choose the room, participant and track events.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again. Each event prints a line such as `[meeting event] chime:AttendeeJoined weekly-review user-...`.

## Before you go live

- **Your sign-in.** `/api/token` gives a token to anyone who opens the page, for any meeting id, within the request limit. Put back the check your Chime join handler had: who is signed in, may they join this meeting, and use their user id as the identity.
- **Who is a viewer.** Here the person ticks **Watch only**. Decide it on the server from the user's role, as you decided the capabilities before.
- **Running both.** A Chime client and a purpleUMe client cannot see each other. Move whole meetings at a time (by meeting id or by release), then remove the Chime calls and their IAM policy.
- **Where people join from.** Rooms run in Fremont, California. If many users are far from there, measure with `listRegions` and `measureRtt` of `@purpleume/rtc` before you move them.
- **Repeated deliveries.** Webhook ids are remembered in memory, per instance. Use a unique index in your database.
- **Messages are not stored.** Keep chat in your backend if people who join later should see it.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. AWS credentials do not work |
| `forbidden` when publishing | The grants do not allow that source; check what `fromChimeAttendee` returned |
| `not in a purpleUMe token: ...` in the server log | Something the capabilities said that a token cannot; see the tables above |
| The message box stays on **Connecting the chat...** | Check that the provider's options have `messages: true` |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the secret of that endpoint, and that nothing in front of the server rewrites the body |
| `limit_exceeded` | The meeting is full for your plan (Free 10, Pro 25, Business 100) |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for Chime's media ports do not apply |

## Test

```sh
npm test
```

runs the tests of `fromChimeAttendee` (no capabilities, a viewer, `Send` and `Content`, receiving some kinds only, receiving nothing, `MediaRegion`, bad input), the token function (one token, the viewer's grants, seats that keep their meeting and their kind, the request limit, a missing secret), the webhook function with deliveries signed in the test (each Chime event type, a dropped connection, repeats, wrong and old signatures, a changed body, unknown types) and the chat. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/).
