# Tokens that allow only some sources, from Node.js

One token function, three roles, three lists of what each may publish. The teacher may send the camera, the microphone and a screen; a student the camera and the microphone; someone who joins by voice only the microphone. The list goes into the token's `sources` grant, and purpleUMe refuses any other source: a student who calls `publishScreen()` gets the error `forbidden`, whatever the page shows.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-camera-only-token&project-name=recipe-camera-only-token&repository-name=recipe-camera-only-token&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20teacher%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a teacher passcode. On Vercel, `public/index.html` is a static file and `api/token.js` is a function.

| File | What it does |
| --- | --- |
| [`api/token.js`](api/token.js) | `SOURCES`, the table from role to sources, and `POST /api/token`: the role from the passcode or the voice-only choice, then a token with that role's `sources` |
| [`lib/seat.js`](lib/seat.js) | The "seat": the identity with an HMAC, so a reconnect gets a token with the same role and sources |
| [`public/index.html`](public/index.html) | The page: publishes what `room.localParticipant.permissions.sources` lists, shows **Share screen** only to the teacher, and **Try the other sources** to see the refusals |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the page and calls the same function |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-camera-only-token
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `TEACHER_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window, type a name and the teacher passcode, and click **Join**: the page says you may publish the camera, the microphone and screen sharing. Join the same room from a private window without the passcode: a student. Use headphones or mute the speakers, or the two windows will feed back.
5. In the student's window, click **Try the other sources**: "Screen sharing is off for the student role in this room." In the teacher's window, click **Share screen**; the student sees it. Join a third time with **Voice only** ticked: no camera tile appears, and trying the camera is refused too.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-camera-only-token`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `TEACHER_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **The role.** `/api/token` makes `teacher-<uuid>` when the request carries the right `TEACHER_PASSCODE`, `voice-<uuid>` when the visitor ticked **Voice only**, and `student-<uuid>` otherwise. A wrong passcode is refused rather than turned into a student, so a typo does not look like success. Asking for voice only is allowed for anyone, since it only takes sources away.
2. **The grant.** `mintFor()` signs the token locally with `new AccessToken({ apiSecret }).mint(...)` and `grants: { publish: true, subscribe: true, sources: SOURCES[role], message: false }`:

   | Role | `sources` |
   | --- | --- |
   | teacher | `['camera', 'microphone', 'screen']` |
   | student | `['camera', 'microphone']` |
   | voice | `['microphone']` |

   A grant you leave out allows everything, so every role, the teacher too, has its list written out. A role added later without a list then fails the tests instead of getting everything.
3. **The page.** After `Room.connect`, `room.localParticipant.permissions.sources` is the list the server accepted. The page publishes the camera and the microphone when they are in it and shows **Share screen** only when `screen` is. The role comes back with the token for the page's text; the token decides.
4. **Enforcement.** `publishCamera()`, `publishMicrophone()` and `publishScreen()` for a source outside the list reject with a `PurpleumeError` whose `code` is `forbidden`, and nothing reaches the others. **Try the other sources** calls them and turns the error into a sentence; a script in the console gets the same answer.
5. **Logging.** Each token is logged with its room, identity, role and sources, so support can answer "why could I not share my screen?".
6. **Reconnecting.** When the SDK reconnects it calls `getToken`; the page sends its seat, and the function signs a token for the same identity, with the same role and sources.

## Before you go live

- **Your sign-in.** The passcode stands in for your users and their roles. Look up the role of the signed-in user for this class in your own data, and take the identity from your user id.
- **Letting a student share.** Sources are fixed for a connection. To let a student present, have a teacher-only route sign a token with `screen` added for that student's identity; the student's page calls `room.disconnect()` and `Room.connect` with it. Joining with the same identity replaces the old connection.
- **Platforms.** The Web and Android SDKs can share the screen; iOS shares the app's own screen. The React Native and Flutter SDKs do not offer screen sharing, so hide the button there. Screen share audio is not sent: a teacher playing a video is heard only through the microphone.
- **Moderation.** If you moderate video, the project's `sources` setting decides whether screens are checked as well as cameras. The source is what the client declares; the token's list is what stops a student from sending a camera labelled as `screen`.
- **The request limits.** The limits are counted in memory. On Vercel each instance counts for itself; add your platform's rate limiting or a shared store.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.
- **HTTPS.** Browsers allow the camera, the microphone and screen capture only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set TEACHER_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `wrong teacher passcode` | Type the passcode exactly; leave the field empty to join as a student |
| `... is off for the student role in this room` | That is the token at work. Join with the teacher passcode to share a screen |
| `Screen sharing: the browser was not allowed to use it` | The screen picker was cancelled, or the browser blocks screen capture for this page |
| A voice-only participant has no tile | Expected: tiles are for video, and they send audio only |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function: a student's token lists the camera and the microphone, the teacher's adds the screen, voice only gets the microphone alone, every role writes its list out, a wrong passcode is refused, voice only cannot be used to get more, a seat keeps the role and cannot be edited into a teacher seat or moved to another room, and passcode guesses are limited. No request goes to purpleUMe.

More: [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [browser SDK](https://purpleume.com/docs/web-sdk/).
