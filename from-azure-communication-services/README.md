# Move a React app from Azure Communication Services to purpleUMe

A Vite + React call as it looks after leaving the Azure Communication Services (ACS) Calling SDK. It keeps the shape most ACS web apps have: the page gets a token, joins a room, and renders the participants and their video. Comments that start with `Was:` show the ACS call each part replaces. The token server comes in two versions that answer the same requests: Node.js with [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server), and C# with ASP.NET Core and `HttpClient`.

**What is ending.** Microsoft retires ACS Rooms and the UI Library after September 30, 2028. The Calling SDK stays, but from then on it is supported only together with Microsoft Teams services. If your users meet in Teams, staying with ACS is the shorter way. Source: [Microsoft's retirement guide](https://learn.microsoft.com/en-us/azure/communication-services/acs-retirement-and-breaking-changes-guide), read on December 22, 2026. [How the two services compare](https://purpleume.com/compare/azure-communication-services/).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`src/useCall.ts`](src/useCall.ts) | The call hook: `Room.connect` with `getToken`, the events, publishing camera and microphone, a StrictMode-safe leave |
| [`src/Call.tsx`](src/Call.tsx) | Participant tiles with `track.attach(el)`, **Mute**, **Stop video**, **Leave**, the event log |
| [`src/session.ts`](src/session.ts) | The requests to your server |
| [`csharp/TokenServer/Program.cs`](csharp/TokenServer/Program.cs) | The C# server: sign-in, `POST /api/token` through `POST /v1/tokens`, the built page |
| [`csharp/TokenServer.Tests/`](csharp/TokenServer.Tests/) | xUnit tests of the C# server in memory |
| [`api/token.js`](api/token.js) | The same token endpoint in Node.js, signed locally, with the Rooms roles as grants |
| [`api/webhooks.js`](api/webhooks.js) | `POST /api/webhooks`: signed events in place of Event Grid (Node.js server only) |
| [`api/session.js`](api/session.js), [`api/_lib.js`](api/_lib.js) | The stand-in for your sign-in: a signed cookie |
| [`server.mjs`](server.mjs) | The Node.js server: the page and the functions in `api/` |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Before you move

1. **Replace the ACS user ids.** ACS made an id for each user, and your database holds it next to your own user id. In purpleUMe the identity is your own user id (1 to 128 characters of `A-Z a-z 0-9 _ . : @ -`). Use it in the new token endpoint. Keep the ACS id column while both services run, and delete it after the last room has moved.
2. **Move room by room.** An ACS client and a purpleUMe client cannot see each other. Store the service with each room or booking, for example `provider = 'acs' | 'purpleume'`. Create new rooms on purpleUMe first, and load the client that the room needs. Rooms already booked can finish on ACS.
3. **Take your recordings and logs out of Azure.** ACS keeps a recording file for 24 hours, so check that every file has been copied to your own storage. Export the call logs you need from Azure Monitor before you delete the resource.

## What changes

### Your server

| ACS | purpleUMe |
| --- | --- |
| Connection string of the resource | API key secret (`pum_sk_...`), on your server only |
| `CommunicationIdentityClient`: create a user, then a token with the `voip` scope | A connection token for one room, with your own user id as the identity |
| `RoomsClient`: create a room, add participants | Nothing to create: a room is a name. It starts with its first participant and ends with the last |
| Role Presenter or Collaborator | `publish: true`, `sources: ['camera', 'microphone', 'screen']` |
| Role Attendee | `publish: true`, `sources: ['camera', 'microphone']` |
| Role Consumer | `publish: false`, `subscribe: true` |
| A Presenter mutes someone else | Your server mutes the track with the [REST API](https://purpleume.com/docs/api/), after checking who asks |
| Event Grid: `CallStarted`, `CallEnded`, `CallParticipantAdded`, `CallParticipantRemoved` | [Webhooks](https://purpleume.com/docs/webhooks/), signed: `room.started`, `room.finished`, `participant.joined`, `participant.left` |
| Call Recording | A recorder participant you run in Go or Python: [Go recorder](../go-recorder/) |

### The page

| ACS Calling SDK | `@purpleume/rtc` |
| --- | --- |
| `new CallClient()`, `createCallAgent(credential, { displayName })`, `callAgent.join({ roomId })` | `Room.connect(token, { getToken })`; the room and the name are in the token |
| `tokenRefresher` of the credential | `getToken`: called when a reconnect needs a fresh token |
| `LocalVideoStream`, `call.startVideo(stream)` | `localParticipant.publishCamera()` |
| `call.stopVideo(stream)` | `localParticipant.unpublish('camera')` |
| `call.mute()`, `call.unmute()` | `localParticipant.setMuted('microphone', true)` and `false` |
| `remoteParticipantsUpdated` on the call | `participantJoined`, `participantLeft` (with a `reason`) |
| `videoStreamsUpdated` on each participant, `isAvailableChanged` on each stream | `trackSubscribed`, `trackUnsubscribed` on the room, for everyone |
| `isMutedChanged` on each participant | `trackMuted` on the room |
| `VideoStreamRenderer`, `createView()`, `view.target` | `track.attach(el)` on your own `<video>` |
| Remote audio, played by the SDK | `track.attach(el)` on an `<audio>` element |
| `call.startScreenSharing()` | `localParticipant.publishScreen()` (add `screen` to the grants) |
| `stateChanged`, `call.callEndReason` | `reconnecting`, `reconnected`, `disconnected` (with a `reason`) |
| `call.hangUp()`, `callAgent.dispose()` | `room.disconnect()` |
| `incomingCall`, `startCall([user])` | People join rooms; ringing is your app's work. See the [family call kiosk](../family-call-kiosk/) |
| UI Library `CallComposite` | No ready-made call screen. Start from the [React hooks and components](https://purpleume.com/docs/react-sdk/) |

## Run it

You need Node.js 20.19 or later and a purpleUMe account. For the C# server you also need the [.NET 8 SDK](https://dotnet.microsoft.com/download) or later, with the ASP.NET Core 8 runtime.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and build the page:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/from-azure-communication-services
   npm install
   npm run build
   cp .env.example .env      # then put the secret in PURPLEUME_API_SECRET
   ```

3. Start one of the two servers.

   C#:

   ```sh
   set -a; . ./.env; set +a  # PowerShell: $env:PURPLEUME_API_SECRET = "pum_sk_..."
   cd csharp/TokenServer
   dotnet run
   ```

   Node.js (with the Vite dev server, so no build is needed):

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two different browsers, or in a normal and a private window: two tabs of one window share the sign-in cookie and so the identity. Join the same room from both, and try **Mute**, **Stop video** and **Leave** while you watch the event log in the other window. Use headphones or mute the speakers, or the two windows will feed back.

### Webhooks

purpleUMe delivers webhooks to a public HTTPS address only, so try this part on a deployed copy of the Node.js server. In the dashboard, add an endpoint with the URL `https://<your app>/api/webhooks` and put its signing secret (`whsec_...`) in `PURPLEUME_WEBHOOK_SECRET`. To check the signature in C#, see [webhook-csharp](../webhook-csharp/).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `from-azure-communication-services/render.yaml`. It runs the Node.js server.

## Before you go live

- **Your sign-in.** A token lets its holder into a room, so check who is asking before you issue one. Both servers refuse `/api/token` without a session, but `/api/session` here lets anyone in under any name. Replace it with the sign-in you have: ASP.NET Core Identity, Microsoft Entra ID or another.
- **Who may enter which room.** ACS Rooms kept that list for you. Look it up in your own database where `roleIn` (Node.js) and the comment in `Program.cs` say so.
- **Webhook repeats and order.** Deliveries are retried until your endpoint answers `2xx`, and can arrive out of order. Put a unique index on the event id in your database.
- **The request limit.** It is counted in memory, per instance. Add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** Set `TRUST_PROXY=1` only behind a proxy that writes `X-Forwarded-For` itself, as Render's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in the environment of the server you started, and restart it |
| `could not get a token` (C#) | The server's log has the API's answer. `unauthorized` means the secret is wrong or revoked |
| `sign in first` | The cookie is missing: open the page from the server itself, not from a file |
| The C# server answers 404 on `/` | Run `npm run build` first, and start it from `csharp/TokenServer` |
| The first window leaves when the second joins | Both have the same identity: use another browser or a private window |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test      # the Node.js functions and the hook, with a fake Room
dotnet test   # the C# server, with a stand-in for the REST API
```

No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [Web SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
