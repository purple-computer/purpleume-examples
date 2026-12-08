# Viewer tokens that cannot publish, from Node.js

One token function, two roles. A speaker's token may publish the camera and the microphone; a viewer's token says `publish: false`, so the viewer sees and hears the speakers and sends nothing. The page reads what the token allows and hides the speaker's buttons, but the token is what keeps a viewer off stage: a viewer who calls `publishCamera()` from the browser console gets the error `forbidden`.

**On the Pro plan, the free allowance and the beta credit cover about 139 hours a month of one speaker and nine viewers during the beta** (720p, video not moderated), and the free allowance alone about 69 hours after it. Viewers are participants and count like speakers. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-viewer-token&project-name=recipe-viewer-token&repository-name=recipe-viewer-token&env=PURPLEUME_API_SECRET,SPEAKER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20speaker%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a speaker passcode. On Vercel, `public/index.html` is a static file and `api/token.js` is a function.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `POST /api/token`: a speaker token when the passcode is right, a viewer token with `publish: false` otherwise |
| [`lib/seat.js`](lib/seat.js) | The "seat": the identity with an HMAC, so a reconnect gets a token with the same role |
| [`public/index.html`](public/index.html) | The page: speakers publish, viewers only watch, both decided from `room.localParticipant.permissions` |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-viewer-token
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `SPEAKER_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window, type a name and the speaker passcode, and click **Join**. Open it in a private window and join the same room without the passcode: that window watches.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-viewer-token`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `SPEAKER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The role.** `/api/token` makes `speaker-<uuid>` when the request carries the right `SPEAKER_PASSCODE` and `viewer-<uuid>` when it carries none. A wrong passcode is refused rather than turned into a viewer, so a typo does not look like success.
2. **The grants.** `new AccessToken({ apiSecret }).mint(...)` signs the token locally with:

   | Role | `grants` | `ttl` |
   | --- | --- | --- |
   | speaker | `{ publish: true, subscribe: true, sources: ['camera', 'microphone'], message: false }` | 600 s |
   | viewer | `{ publish: false, subscribe: true, message: false }` | 300 s |

   Anything left out of `grants` is allowed, so the viewer's `publish: false` is written out.
3. **The page.** After `Room.connect`, the page reads `room.localParticipant.permissions`, which reflects the token as the server accepted it. With `canPublish` false it shows "Watching" and publishes nothing; otherwise it publishes the camera and the microphone. Video tiles appear on `trackSubscribed`, so viewers, who publish nothing, never get a tile.
4. **Enforcement.** The grant is checked by the SDK and by the media server. `publishCamera()`, `publishMicrophone()` and `publishScreen()` on a viewer's connection reject with `forbidden`, and nothing reaches the other participants.
5. **Reconnecting.** The token is for joining; people already in the room stay connected after it expires. When the SDK reconnects it calls `getToken`, the page sends its seat, and the function signs a new token with the same identity and role.

## Before you go live

- **Your sign-in.** The passcode stands in for your users and their roles. Look up the role of the signed-in user for this room in your own data, and take the identity from your user id.
- **Bringing a viewer on stage.** Grants are fixed for a connection. To promote a viewer, have a staff-only route sign a speaker token for the same identity; the viewer's page calls `room.disconnect()` and `Room.connect` with the new token. Joining with the same identity replaces the old connection.
- **Room size.** Every viewer is a participant and counts toward the room limit of your plan (Free 10, Pro 25, Business 100). For larger audiences, put the speakers in a room and serve viewers with [WHEP](https://purpleume.com/docs/whep/) pages or HLS from a Go participant ([webrtc-to-hls](../webrtc-to-hls/)).
- **The request limits.** The limits are counted in memory. On Vercel each instance counts for itself; add your platform's rate limiting or a shared store.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set SPEAKER_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `wrong speaker passcode` | Type the passcode exactly; leave the field empty to watch |
| "Watching" but no video | No speaker is in the room yet, or they joined another room name |
| No sound for a viewer | Click **Play sound**: the browser waits for a click before playing audio |
| `forbidden` in the console | That is a viewer trying to publish; the token does not allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: viewer tokens carry `publish: false` and no sources and live 300 seconds, speaker tokens carry the camera and the microphone, a wrong passcode is refused, a viewer seat brings back a viewer and cannot be edited into a speaker seat or moved to another room, and the request limit. No request goes to purpleUMe.

More: [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
