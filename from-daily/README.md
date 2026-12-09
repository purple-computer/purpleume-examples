# Move a React app from Daily to purpleUMe

A Vite + React team call as it looks after leaving Daily's call object and daily-react. The server keeps building the meeting token properties it gave Daily (`room_name`, `user_name`, `is_owner`, `exp`, `start_video_off`, ...) and translates them into a purpleUMe token, with no room to create first. The page swaps `DailyProvider` and the daily-react hooks for [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react), keeps `useAppMessage` with the same signature on top of room messages, and the owner's **Eject** goes through your server to the REST API. The Daily room URL becomes a link to your own page.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-daily&project-name=from-daily&repository-name=from-daily&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20passcode%20for%20the%20room%20owner&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a passcode for room owners. On Vercel, Vite builds the page and `api/token.js` and `api/eject.js` run as functions.

| File | What it does |
| --- | --- |
| [`api/_meeting.js`](api/_meeting.js) | `fromMeetingTokenProperties`: Daily meeting token properties in, the options of `AccessToken.mint` out, with the owner flag, the join preferences, `nbf` and what was dropped |
| [`api/token.js`](api/token.js) | `POST /api/token`: the properties the app gave on Daily, translated and signed; the owner also gets a proof for `/api/eject` |
| [`api/eject.js`](api/eject.js) | `POST /api/eject`: checks the owner's proof and calls `participants.remove`, in place of `updateParticipant(id, { eject: true })` |
| [`src/useAppMessage.ts`](src/useAppMessage.ts) | daily-react's `useAppMessage({ onAppMessage })` and `sendAppMessage(data, to)`, on `useMessages` |
| [`src/Call.tsx`](src/Call.tsx) | Tiles, screen shares, the controls, **Raise hand** (an app message to everyone), **Eject** for the owner, the invite link |
| [`src/App.tsx`](src/App.tsx), [`src/session.ts`](src/session.ts) | The join form (the room from `?room=`), `RoomProvider`, the token and eject requests |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same two functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### Rooms and meeting tokens

| Daily | purpleUMe |
| --- | --- |
| `POST /v1/rooms` before anyone joins; room `exp`, `max_participants` | Nothing to create: a room starts with its first participant and ends with the last. Room size comes from your plan (Free 10, Pro 25, Business 100) |
| Room URL `https://<team>.daily.co/<room>` | A link to your page with the room name (`/?room=team-sync`); the page asks for the name and your server mints the token |
| Private rooms and knocking | Your server mints a token only for people who may enter; for a lobby, mint it after the owner admits them |
| `POST /v1/meeting-tokens` | `new AccessToken({ apiSecret }).mint(...)`, signed locally |
| `room_name`, `user_id`, `user_name` | `room`, `identity`, `name` |
| `exp` (a time) | `ttl` (seconds from now, at most a day). Expiry matters only when joining |
| `nbf` | Do not hand out the token before then (`/api/token` answers `403`) |
| `is_owner`, `permissions.canAdmin` | Server routes that check who is asking and call the REST API ([`api/eject.js`](api/eject.js)) |
| `enable_screenshare`, `permissions.canSend` | `grants.sources` (`camera`, `microphone`, `screen`); `canSend: false` is `publish: false` |
| `start_video_off`, `start_audio_off` | The page decides whether to publish; here the server passes them on as `join` |
| `eject_at_token_exp`, `eject_after_elapsed` | Your server removes people with `participants.remove` when their time is up |
| `permissions.hasPresence: false` | Dropped: everyone in a room is a participant |

### The React app

| `@daily-co/daily-js` / `@daily-co/daily-react` | `@purpleume/react` |
| --- | --- |
| Prebuilt (`createFrame`) | Your own call screen, as in [`src/Call.tsx`](src/Call.tsx) |
| `Daily.createCallObject()`, `<DailyProvider callObject>`, `join({ url, token })` | `<RoomProvider getToken>`: mounting joins, unmounting leaves |
| `useParticipantIds()`, `useParticipant(id)`, `useLocalSessionId()` | `useParticipants()` (objects, you first), `useLocalParticipant()` |
| `<DailyVideo sessionId type="video">`, `useVideoTrack(id)` | `<VideoTrack track={participant.camera}>` |
| `<DailyAudio />` | `<RoomAudio />` |
| `useScreenShare()`, `startScreenShare()` | `useScreenShare()`, `useTracks({ sources: ['screen'] })` |
| `setLocalVideo(false)`, `setLocalAudio(false)` | `useCamera().toggle()` (unpublishes), `useMicrophone().setMuted(true)` |
| `session_id` | `identity`, which you choose and which stays the same across reconnects |
| `useAppMessage({ onAppMessage })`, `sendAppMessage(data, '*' or sessionId)` | The same calls in [`src/useAppMessage.ts`](src/useAppMessage.ts), on `useMessages('app-message')`; `to` is an identity |
| `useMeetingState()`, `left-meeting` | `useRoom().state`, the provider's `onDisconnected(reason)` (`kicked` after an eject) |
| `participant-joined`, `participant-left`, `track-started` | `useRoomEvent('participantJoined' / 'participantLeft' / 'trackSubscribed', ...)` |
| `network-quality-change` | `participant.connectionQuality`, `useRoomStats()` |

### Your server

| Daily | purpleUMe |
| --- | --- |
| `updateParticipant(id, { eject: true })` (owner's page) | `client.participants.remove(room, identity)`; with `ban: true` the identity stays out until its tokens expire |
| `updateParticipant(id, { setAudio: false })` | `client.participants.mute(room, identity, { muted: true, sources: ['microphone'] })`: it holds until the room closes or your server lifts it |
| `DELETE /v1/rooms/:name` | `client.rooms.close(room)` |
| `meeting.started`, `meeting.ended` webhooks | `room.started`, `room.finished` (with the session's usage) |
| `participant.joined`, `participant.left` | `participant.joined`, `participant.left` (with `reason` and `durationSeconds`) |
| Cloud recording | A recorder participant you run in Go or Python: [Go recorder](../go-recorder/) |
| Transcription | A Python participant that hears the room and sends captions with `send_transcript` ([join from the server](https://purpleume.com/docs/join-from-server/)) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-daily
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and join with the owner passcode. Open the invite link under the controls in a private window and join without it, with **Join with the camera off** ticked. Click **Raise hand** there and watch the owner's window; click **Eject** in the owner's window. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4203 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-daily/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Properties in, token out.** `meetingTokenProperties()` is what the Daily version posted to `/v1/meeting-tokens`. `fromMeetingTokenProperties` maps it: `room_name` to the room, `user_id` to the identity (here a new `user-...` when there is none), `user_name` to the name, `exp` to a ttl, screen share settings to `sources`. It logs what it dropped.
2. **The owner.** The token itself allows the owner nothing extra. The answer carries `owner: true` and an HMAC of the room and identity that only this server can make. **Eject** posts it to `/api/eject`, which checks it and calls `participants.remove`. The ejected page ends with the reason `kicked`.
3. **Start with the camera off.** `start_video_off` comes back as `join.video: false`, and the page publishes only the microphone. The camera button starts it later.
4. **App messages.** `useAppMessage` keeps daily-react's signature: `sendAppMessage({ raised: true }, '*')` sends JSON on the `app-message` topic to everyone, and an identity in place of `'*'` sends to that person only. `onAppMessage` runs once per message, with `fromId` filled in by purpleUMe's servers.
5. **The link.** The invite is `/?room=<name>`. Whoever opens it gets the join form with the room filled in, and their own token from your server.
6. **Reconnecting.** A seat (an HMAC of the identity) lets `getToken` fetch a fresh token for the same identity when a reconnect needs one.

## Before you go live

- **Who may join, who owns.** `/api/token` gives a token to anyone who opens the page, and makes an owner of whoever knows `HOST_PASSCODE`. Check your sign-in there, decide whether this user may enter this room, set `user_id` from your user record, and decide `is_owner` from your data, as your Daily code did.
- **Raised hands are not stored.** Messages reach the people in the room at that moment. Someone who joins later does not see hands raised before; keep that state on your server if it matters.
- **Ban or not.** Daily's eject let people come back with a new token. To keep them out, pass `{ ban: true }` in `api/eject.js` and keep token lifetimes short.
- **Running both.** A Daily client and a purpleUMe client cannot see each other. Move whole rooms at a time, then stop creating Daily rooms.
- **Webhooks.** Create an endpoint in the dashboard, verify the signature on the raw body, de-duplicate on the event `id`, and map the events as in the table. The [webhook receiver example](../webhooks/) has the code.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong owner passcode` | Type the server's `HOST_PASSCODE`, or leave the field empty to join as a guest |
| `only the owner may eject` | The page has no owner proof; join with the owner passcode |
| `not in a purpleUMe token: ...` in the server log | Meeting token properties with no place in a token; see the table above |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. A Daily API key does not work |
| `limit_exceeded` | The room is full for your plan |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of `fromMeetingTokenProperties` (names, `exp` to ttl and its limits, owner flags, `enable_screenshare` and `canSend`, the join preferences, `nbf`, what is dropped, no `room_name`), of the token function (a guest, the owner's proof, camera off, seats, the checks, the request limit), of the eject function with a recorded REST client (the owner removes, forged or misplaced proofs, bad input, someone already gone) and of `useAppMessage` (to everyone and to one, each message once, not your own, bad JSON). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
