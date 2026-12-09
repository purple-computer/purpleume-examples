# Audio-only voice room in plain JavaScript

A browser voice room. Every token says `maxResolution: 'audio'`, so the room carries sound only and its minutes are billed at the audio rate. Speakers (people who type the speakers' passcode) publish their microphone; everyone else listens with a token that cannot publish at all. The page shows a list of people instead of video tiles, with who is on the mic and who is muted. One HTML file with no build step, a small module for the list, and one small function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 660 hours a month of a ten-person voice room during the beta** (audio only), and the free allowance alone about 330 hours after it. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-audio-only-room-vanilla&project-name=recipe-audio-only-room-vanilla&repository-name=recipe-audio-only-room-vanilla&env=PURPLEUME_API_SECRET,SPEAKER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20speakers&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the speakers' passcode. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/index.html`](public/index.html) | The page: joins the room, publishes the microphone for speakers, plays everyone through hidden `<audio>` elements, the list of people, **Mute** and **Play sound** |
| [`public/voice.js`](public/voice.js) | The list of people (speakers first, muted or on the mic, listeners) and the status line |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the speakers' passcode, limits requests per IP address, and signs an `audio` token: the microphone for speakers, nothing to publish for listeners |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-audio-only-room-vanilla
   npm install
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `SPEAKER_PASSCODE`. Then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private). In the first, type the passcode before **Join**: the browser asks for the microphone only. In the second, leave it empty: no prompt at all, and you hear the first window. Wear headphones, or the two windows will echo.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-audio-only-room-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `SPEAKER_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The room's class.** `api/token.js` mints every token with `maxResolution: 'audio'`. The first participant fixes it for the room; the server refuses camera and screen video there with `forbidden`, whatever the token's sources say, and the page reads it back from `room.limits.maxResolution` for the status line.
2. **Two roles, two sets of grants.** Speakers get `{ publish: true, sources: ['microphone'] }`, listeners `{ publish: false, sources: [] }`, both with `subscribe: true`. The passcode is compared on the server in constant time; a wrong one answers 403.
3. **Publishing.** After `Room.connect`, the page reads `room.localParticipant.permissions.canPublish` and calls `publishMicrophone()` only for speakers. Listeners are never asked for a device.
4. **Hearing.** Each `trackSubscribed` is a microphone; `track.attach()` gives an `<audio>` element that goes into a hidden container. Listeners often join without having clicked anything that plays sound, so `playbackBlocked` shows **Play sound**, whose click calls `room.resumePlayback()`.
5. **The list.** `trackPublished`, `trackUnpublished`, `trackMuted`, `participantJoined` and `participantLeft` rebuild the list from `room.remoteParticipants`: a participant with a microphone publication is a speaker, `publication.muted` says muted.
6. **Reconnecting keeps the role.** The function returns a "seat" (identity, role and an HMAC). The SDK's `getToken` sends it back on reconnect; a listener who edits `listener` into `speaker` gets 400.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Who speaks.** A shared passcode is a stand-in. In your application, take the role from the signed-in user (the host, the panel) in `api/token.js`, and take the identity from your user id.
- **Bringing a listener up.** Grants live in the token: to let a listener speak, your server mints a speaker token and the page connects again with it. A raised hand can travel as a [room message](https://purpleume.com/docs/messages/) (give the token `message: true`).
- **Muting someone else.** Your server can mute a speaker through the REST API; that mute lasts until the room closes and only the server can lift it.
- **Room size.** One room holds 10 people on Free, 25 on Pro and 100 on Business.
- **The request limit.** It is counted in memory, per instance on Vercel, and also slows down passcode guessing. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `passcode: not the speakers' passcode` | Type the passcode exactly, or leave the field empty to listen. With `SPEAKER_PASSCODE` unset or shorter than 12 characters, nobody can speak |
| `The microphone could not be used` | Allow the microphone in the browser's site settings, or join without the passcode to listen |
| Silence on a listener's page | Click **Play sound**; the browser blocked autoplay |
| `forbidden` with `room_resolution_mismatch` | Another app of the same project opened the room with another `maxResolution`; use another room name |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |

## Test

```sh
npm test
```

runs the tests of the token function (every token `audio`, listeners publish nothing, speakers the microphone only, a wrong or short passcode, seats that keep the role and cannot be edited, the room and name checks, the request limit), of the list module and of `server.mjs`. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/#playback-and-autoplay), [server SDKs](https://purpleume.com/docs/server-sdks/).
