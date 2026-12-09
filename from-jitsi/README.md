# Move a React app from a self-hosted Jitsi to purpleUMe

A Vite + React meeting as it looks after leaving a self-hosted Jitsi: no Prosody, Jicofo, videobridge or TURN server to run, and no iframe. The token endpoint keeps the JWT claims your app signed for Prosody (the room, the user, the moderator flag, the features) and translates them into a purpleUMe token. The call UI that Jitsi Meet drew is now your own, on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react). The moderator's Mute, Stop video and Kick out go through your server, which checks who asks and calls the REST API. The tables below map each piece of Jitsi to what replaces it.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=from-jitsi&project-name=from-jitsi&repository-name=from-jitsi&env=PURPLEUME_API_SECRET,MODERATOR_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20moderator%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret, and the passcode that makes someone a moderator. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`api/_claims.js`](api/_claims.js) | `fromJitsiClaims`: the claims of a Jitsi JWT in, the room, identity, name, metadata and grants out, and a list of what has no place in a purpleUMe token |
| [`api/token.js`](api/token.js) | `POST /api/token`: the claims the app signed for Prosody, translated and signed for purpleUMe; no meeting URL in the answer |
| [`api/moderate.js`](api/moderate.js) | `POST /api/moderate`: a moderator's Mute, Stop video, Allow and Kick out, checked against the moderator's seat and done with `participants.mute` and `participants.remove` |
| [`src/App.tsx`](src/App.tsx) | The join form (with the moderator passcode), and `RoomProvider` in place of `JitsiMeetExternalAPI` |
| [`src/Call.tsx`](src/Call.tsx) | The tiles with the moderator badge and menu, the toolbar, and the notice when a moderator turned your microphone or camera off |
| [`src/Chat.tsx`](src/Chat.tsx), [`src/chatPayload.ts`](src/chatPayload.ts) | The chat that Jitsi carried over XMPP, on `useMessages('chat')` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## What changes

### The servers you run

| Self-hosted Jitsi | purpleUMe |
| --- | --- |
| Prosody (signaling, authentication), Jicofo (conferences), Jitsi Videobridge (media) | purpleUMe's servers; your app keeps one token function |
| coturn or another TURN server | Nothing to run: the SDK connects to purpleUMe's edges |
| Scaling videobridges and their Octo regions | Rooms run in Fremont, California; `listRegions` and `measureRtt` of `@purpleume/rtc` measure the way there |
| Jibri (recording, live streaming) | A participant you run: [Go recorder](../go-recorder/), [Room to RTMP](../room-to-rtmp/) |
| Jigasi (phone dial-in, transcription) | A Go or Python participant: [join from the server](https://purpleume.com/docs/join-from-server/), [Python voice agent](../python-voice-agent/) |

### The token

| Jitsi JWT (Prosody token authentication) | purpleUMe |
| --- | --- |
| `app_id` and `app_secret`, HS256 | One secret (`pum_sk_...`); `new AccessToken({ apiSecret }).mint(...)` signs with EdDSA, locally |
| `aud`, `iss`, `sub` (your domain or tenant) | Dropped: the key id in the token names your project |
| `room` | `room`. `"*"` (every room) has no counterpart: a token is for one room |
| `context.user.id` | `identity` (1 to 128 characters of `A-Z a-z 0-9 _ . : @ -`) |
| `context.user.name`, `avatar` | `name`, and `metadata` (here `{"role", "avatar"}`), both shown to everyone in the room |
| `context.user.email` | Dropped: keep it in your database |
| `context.user.moderator: "true"` | `metadata` says `moderator` for the badge; the powers live in your server ([`api/moderate.js`](api/moderate.js)) |
| `context.features["screen-sharing"]` | `grants.sources` with or without `screen` |
| `context.features.recording`, `livestreaming`, `transcription` | Dropped and logged: a program of yours joins the room instead |
| `exp` of an hour or a day | `ttl` in seconds (60 to 86400). Expiry matters only when joining |
| The JWT in the meeting URL (`?jwt=...`) | The token goes to the page in a JSON answer and never into an address |

### The page

| Jitsi Meet iframe API / `lib-jitsi-meet` | `@purpleume/react` / `@purpleume/rtc` |
| --- | --- |
| `new JitsiMeetExternalAPI(domain, { roomName, jwt, parentNode })` | `<RoomProvider getToken options>`: mounting joins, unmounting leaves |
| `JitsiConnection`, `initJitsiConference(room)`, `conference.join()` | `Room.connect(token, { getToken })` |
| Jitsi Meet's prejoin page | Your form; publish once `useRoom().state` is `connected` |
| `executeCommand('toggleAudio')`, `toggleVideo`, `toggleShareScreen` | `useMicrophone()`, `useCamera()`, `useScreenShare()`: `toggle()`, `start()`, `stop()` |
| `executeCommand('hangup')`, `api.dispose()` | `useRoom().disconnect()`, or unmount the provider |
| The tile view, `TRACK_ADDED` and `track.attach(element)` | `useParticipants()` and `<VideoTrack track>` |
| `participantJoined`, `participantLeft`, `USER_JOINED`, `USER_LEFT` | `participantJoined`, `participantLeft` (with a `reason`) |
| `participantKickedOut` for the one removed | `onDisconnected` with reason `kicked` |
| Last-N and the bridge's layer choice | `adaptiveStream: true` ([simulcast](https://purpleume.com/docs/simulcast/)) |
| `executeCommand('sendChatMessage')`, `incomingMessage`, `sendTextMessage`, `MESSAGE_RECEIVED` | `useMessages('chat')`, or `room.sendMessage(payload, { topic, to })` |
| Raise hand, reactions, polls | Messages on their own topics: [raise hand](../recipe-raise-hand-react/), [reactions](../recipe-reactions-react/) |
| Lobby | Your server mints the token only after a host admits the person ([telehealth](../telehealth/) works this way) |
| Breakout rooms | More rooms: mint a token for the breakout room, join it, then join the main room again |
| Background blur and virtual backgrounds | Remove them from the page; the camera is sent as captured |

### Moderation

| Jitsi moderator | purpleUMe |
| --- | --- |
| Mute (`muteParticipant(id, 'audio')`) | Your server: `participants.mute(room, identity, { muted: true, sources: ['microphone'] })`. It holds until the room closes, even if they publish again or rejoin |
| Stop video | `participants.mute(room, identity, { muted: true, sources: ['camera'] })` |
| Ask to unmute, Allow to speak | `participants.mute(..., { muted: false })`: only your server lifts its own mute |
| Kick out (`kickParticipant(id)`) | `participants.remove(room, identity)`, with `{ ban: true }` to keep the identity out until its tokens expire |
| Mute everyone | `participants.list(room)` and a mute for each |
| End meeting for all | `rooms.close(room)` |
| The moderator role checked by Prosody | Your server checks who asks: here the identity in the moderator's seat starts with `mod-` |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-jitsi
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `MODERATOR_PASSCODE` of 12 or more characters, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type a name and the moderator passcode, and join. In a private window, join the same room with a name and no passcode. Use headphones or mute the speakers, or the two windows will feed back.
5. In the moderator's window, the other person's tile has **Mute**, **Stop video**, **Allow** and **Kick out**. Press **Mute**: the other window says a moderator turned the microphone off, and its own **Unmute** cannot bring it back until you press **Allow**. **Kick out** sends them back to the form.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4392 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-jitsi/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `MODERATOR_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The claims, translated.** `jitsiClaimsFor(room, identity, name, moderator)` is what the Jitsi version signed. `fromJitsiClaims` turns it into the room, the identity, the name, `{"role":"moderator"}` or `{"role":"participant"}` in the metadata, and the grants, and logs what it dropped (recording and live streaming belong to programs you run now).
2. **No URL.** The answer is `{ token, identity, moderator, seat }`. The page joins with the token inside `RoomProvider`; there is no Jitsi domain to open and no JWT in an address bar.
3. **Who moderates.** The moderator passcode stands in for your sign-in. A moderator's identity starts with `mod-`, so the role travels with the identity, and the seat (an HMAC of the identity with the room) brings it back on a reconnect.
4. **Moderation on the server.** A page cannot mute anyone. The moderator's page posts its seat, the action and the target to `/api/moderate`, which checks the seat and calls `participants.mute` or `participants.remove` with the API key. A server mute shows on the muted person's page through `mutedByServer` of `useMicrophone()` and `useCamera()`, and their own **Unmute** does not lift it.
5. **The UI is yours.** The tiles, the moderator badge (read from the metadata) and the toolbar are a few components. With `adaptiveStream: true`, small or hidden video is received at a lower layer, as Last-N did on the bridge.
6. **Chat on a topic.** Messages on the `chat` topic replace the XMPP chat. Anyone with the message grant can send on any topic, so `decodeChat` checks the shape and lines are drawn as text.

## Before you go live

- **Your sign-in.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit, and `MODERATOR_PASSCODE` stands in for the moderator role. Put back the user check your Jitsi JWT code had, and set the moderator from your user's role.
- **Who may moderate which room.** Here a moderator moderates the room of their seat. If only the room's owner should, check that in `api/moderate.js`.
- **Links already shared.** Keep the old Jitsi running for a while, or redirect its meeting URLs to your new page, so links in calendars still work. A Jitsi client and a purpleUMe client cannot see each other.
- **Where people join from.** Your Jitsi ran where you put it. Rooms now run in Fremont, California: measure with `listRegions` and `measureRtt` from where your users are, and compare the quality before you switch everyone.
- **Messages are not stored.** Keep chat in your backend if people who join later should see it.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret and the passcode in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong moderator passcode` | Type the value of `MODERATOR_PASSCODE`; it must be 12 or more characters, or nobody can moderate |
| `moderators only` | Only a page that joined with the moderator passcode can mute or remove |
| `not in the room` | That person left before the action reached the server |
| `unauthorized` | Check that the secret is a purpleUMe secret (`pum_sk_...`), complete, and not revoked. Your Jitsi app secret does not work |
| `not in a purpleUMe token: ...` in the server log | Claims that belong to programs you run now; see the tables above |
| `limit_exceeded` | The room is full for your plan (Free 10, Pro 25, Business 100) |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/). Firewall rules written for your videobridge (UDP 10000) do not apply |

## Test

```sh
npm test
```

runs the tests of `fromJitsiClaims` (the room, the user, the moderator flag as a string or a boolean, screen sharing, the dropped features and email, a token for every room, bad input), the token function (participants and moderators, a wrong or missing passcode, seats that keep the role, forged seats, the request limit), the moderation function with a stand-in for the REST client (each action, moderator seats only, unknown actions, yourself, someone who left) and the chat. No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
