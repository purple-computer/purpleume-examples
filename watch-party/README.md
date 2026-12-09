# Watch party: a video together, with faces on

A host starts a party with the URL of a video file and sends the invite link to friends. Everyone sees the others in small camera tiles beside the player, and play, pause and seek from anyone move every player to the same position. Each browser plays the video itself; purpleUMe carries the cameras and microphones, and room messages carry the playback state. Built with Vite, React and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=watch-party&project-name=watch-party&repository-name=watch-party&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20host%20passcode%20of%2012%20or%20more%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the passcode hosts type to start a party. On Vercel, Vite builds the page and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`src/Party.tsx`](src/Party.tsx) | The party: the player, the playback messages, the late joiner's question, drift correction, reactions, and the microphone choice |
| [`src/playback.ts`](src/playback.ts) | The playback state as plain functions: messages in and out, the expected position, which answer to a late joiner counts |
| [`src/App.tsx`](src/App.tsx) | Start a party, the invite link, the join form, and `RoomProvider` with `options={{ messages: true, adaptiveStream: true }}` |
| [`api/party.js`](api/party.js) | `POST /api/party`: checks the host passcode and returns an invite signed by the server (the room and the video) |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the invite and signs a token for that room with the `message` grant and `maxResolution: '720p'` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later, a purpleUMe account, and the https URL of a video file the browsers can play (MP4 with H.264, or WebM).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/watch-party
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of 12 or more characters, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type the passcode and the video URL, and click **Start a party**. Copy the invite link, join with your name, and open the link in a private window to join as a friend. Use headphones or mute the speakers, or the two windows will feed back.
5. Press **Play** in one window: the other plays from the same position. Move the slider, pause from the other side, or join from a third window while it plays.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `watch-party/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The invite.** `api/party.js` picks a room name (`party-` and 12 hex digits) and signs it together with the video URL. The invite goes after `#invite=` in the link, which the browser does not send to any server. `api/token.js` mints a token only for the room inside a valid invite, so a page cannot ask for another room.
2. **The token.** The grants are written out: camera and microphone, subscribe, and `message: true` for the playback and reaction messages. `maxResolution: '720p'` is the same in every token of the party. A "seat" brings a friend back with the same identity when the SDK asks for a new token while reconnecting.
3. **The film stays out of the call.** Every browser loads the same file from its URL. Only the playback state moves through the room, a few dozen bytes per message. Cameras are captured at 640x360, and `RoomProvider` connects with `adaptiveStream: true`, so each small tile receives a small layer and the cameras leave the bandwidth to the film.
4. **Whole states, not changes.** Play, pause and seek all send `{"t":"state","playing":true,"position":31.2}` on the `playback` topic. A receiver applies it at once and remembers when it arrived, so it knows where the film should be a moment later. The latest message wins; a repeated one does no harm.
5. **Late joiners.** When messages open, a newcomer sends `{"t":"hello"}`. Everyone who is in step answers with the current state and `reply: true`, with `to` set to the newcomer, and the newcomer applies the first answer only. No single answerer is relied on: someone who closed the laptop stays in the participant list for a while and would never answer. In an empty room nobody answers, and after two seconds the party starts paused at 0. After a reconnect the question goes out again.
6. **Drift.** Every two seconds each player compares its position with the expected one and seeks when it is more than a second away, so a slow network or a stalled player comes back into line.
7. **Reactions.** The buttons send one of five emoji on the `reaction` topic with `useMessages('reaction')`, and the same hook lists what arrives; only those five are shown.
8. **The microphone.** Each person can mute their microphone while the film plays and hold **Hold to talk** to speak. It uses `setMuted` of `useMicrophone`, so the track stays published and the change is immediate.

## Before you go live

- **Who may start a party.** `HOST_PASSCODE` stands in for your sign-in. Check your own session in `api/party.js`, and keep a list of parties if you want to end them or limit them per user.
- **Who may join.** Anyone with the invite link joins that party until you change `PURPLEUME_API_SECRET`. To end invites earlier, put an expiry time into the signed invite or store parties and check them in `api/token.js`.
- **The video.** Use files you have the rights to share with the people in the party, from storage that allows them to be played on your site. DRM-protected streams and pages of video sites cannot be controlled this way.
- **Room size.** Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret and the passcode in it |
| `Set PURPLEUME_API_SECRET on the server` or `Set HOST_PASSCODE ...` | Put the values in `.env` and restart, or add them to the project's environment variables |
| `wrong passcode` | Type the value of `HOST_PASSCODE` |
| `invite: not a party of this server` | The link was cut off, or the server's API key secret changed since the invite was made |
| The player stays black | Open the video URL in the browser on its own; the file's host must allow it, and the format must be one the browser plays |
| **Click to play** | The browser refused to start the film with sound; click it |
| One player keeps jumping | Its network cannot load the file fast enough; use a smaller file |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the two functions (the passcode, the signed invite, the room of the token, its grants and `maxResolution`, seats, the request limit) and of the playback rules (messages from other browsers, the expected position, drift correction, the first answer for a late joiner, the microphone). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/).
