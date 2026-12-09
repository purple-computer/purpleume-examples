# Rooms and participants from Node.js (operator console)

An operator console in Node.js for the rooms of your project, built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) without a framework. It lists the rooms that are open now, shows who is in one and what they publish, and lets an operator mute a microphone, remove or ban a participant, send an announcement, close a room, and look into a room without being seen on camera. The console page calls small JSON functions protected by an admin passcode; the API key secret stays on the server. A call page lets you open rooms to try it on.

**Status:** This example has not yet been tested on Vercel or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The REST calls cost nothing; an operator looking into a room counts as a participant while connected. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=rest-node&project-name=rest-node&repository-name=rest-node&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20an%20admin%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and an admin passcode. On Vercel, the pages in `public/` are static files and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/rooms.js`](api/rooms.js) | `GET /api/rooms`: the open rooms (`rooms.listAll`); with `?room=` one room (`rooms.get`) and its participants with their tracks (`participants.listAll`) |
| [`api/participant.js`](api/participant.js) | `POST /api/participant`: `remove`, `ban`, `mute` and `unmute` one person (`participants.remove`, `participants.mute`) |
| [`api/room.js`](api/room.js) | `POST /api/room`: `close` a room (`rooms.close`) or send an announcement (`rooms.sendMessage`) |
| [`api/staff-token.js`](api/staff-token.js) | `POST /api/staff-token`: a watch-only token for the **Look in** page |
| [`lib/admin.js`](lib/admin.js) | The passcode check of all of them, a request limit, purpleUMe's error codes passed on, and the audit line |
| [`api/token.js`](api/token.js) | `POST /api/token`: a guest token for the call page |
| [`public/index.html`](public/index.html) | The console: open rooms, people, buttons, refreshed every 5 seconds |
| [`public/watch.html`](public/watch.html), [`public/call.html`](public/call.html) | Looking into a room, and the call page for guests |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the pages and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-node
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose an `ADMIN_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/call.html in two windows and join the same room. Use headphones or mute the speakers, or the two windows will feed back.
5. Open http://localhost:3000, sign in with the passcode, and click **Open** next to the room. Try **Mute mic** (the track shows as muted), **Unmute**, an announcement (it appears on both call pages), **Look in** (a new tab shows both cameras, and you appear in the list without tracks), **Remove** and **Close room**.

### On Railway

Create a service from your copy of this repository and set its root directory to `rest-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `ADMIN_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Rooms are not created here.** A room exists while someone is in it: it starts when the first participant joins with a token for its name, and ends when the last one leaves or it is closed. A room that is not open answers `not_found`, which the console passes on as `404`.
2. **The calls.** Each function makes the SDK calls behind one button:

   | Function | SDK call | REST |
   | --- | --- | --- |
   | `GET /api/rooms` | `rooms.listAll()` | `GET /v1/rooms`, page after page |
   | `GET /api/rooms?room=` | `rooms.get`, `participants.listAll` | `GET /v1/rooms/{room}`, `GET /v1/rooms/{room}/participants` |
   | `remove` | `participants.remove(room, identity)` | `DELETE /v1/rooms/{room}/participants/{identity}` |
   | `ban` | `participants.remove(room, identity, { ban: true })` | the same with `?ban=true` |
   | `mute`, `unmute` | `participants.mute(room, identity, { muted, sources: ['microphone'] })` | `POST .../participants/{identity}/mute` |
   | `message` | `rooms.sendMessage(room, { payload, topic: 'announcements' })` | `POST /v1/rooms/{room}/messages` |
   | `close` | `rooms.close(room)` | `DELETE /v1/rooms/{room}` |

3. **The passcode.** The console keeps it in `sessionStorage` and sends it as `Authorization: Bearer ...`. Being a header, not a cookie, another site cannot make the browser send it. `lib/admin.js` compares it in constant time and allows 60 requests a minute per address before anything reaches purpleUMe.
4. **Remove and ban.** Both disconnect the participant; their page gets `disconnected` with the reason `kicked`, and the `participant.left` webhook says `kicked` or `banned`. After a remove they could join again at once. After a ban the identity cannot join that room until its current tokens expire; after that, only your application decides, by not minting them new ones.
5. **Mute.** A mute from the server holds for that identity and source until the room closes, even if they publish again or rejoin. Only the server can lift it: **Unmute** sends `muted: false`.
6. **Announcements.** `sendMessage` reaches everyone whose page connected with `messages: true` and listens for `message`; `from` is absent, so the page knows the server sent it. It is not stored: whoever joins later does not get it.
7. **Looking in.** `api/staff-token.js` mints a 10-minute token with `publish: false`. `watch.html` joins with it and shows every camera; the others see a participant named Staff with no tracks.

## Before you go live

- **Real sign-in.** One shared passcode is a placeholder. Put the console behind your company's sign-in, so each action is tied to a person, and add CSRF protection if you move the passcode into a cookie.
- **The audit log.** Each action is written to standard output with the room, the identity and the address. Keep it in a database with who did it and why, so you can answer appeals.
- **Closing rooms.** A closed room starts again as soon as someone joins with a valid token. To keep people out, stop minting tokens for that room in your application, or ban the identities.
- **Site-wide blocks.** A ban covers one room. To keep someone out everywhere, mark the user in your own database and have your token route refuse them.
- **A participant in your server.** No media passes through this console. To hear or record a room from your server, join it from [Go or Python](https://purpleume.com/docs/join-from-server/); see [webrtc-to-hls](../webrtc-to-hls/).
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET ...` or `Set ADMIN_PASSCODE to at least 12 characters` | Add the value to `.env` or to the project's environment variables, and restart |
| `Could not list the rooms: wrong passcode` | Reload the page and sign in again with `ADMIN_PASSCODE` |
| `No room is open.` | Rooms appear only while someone is in them. Join one from the call page first |
| `That room is no longer open.` or `... failed: not_found` | Everyone left, or the room was closed; press **Refresh** |
| `unauthorized` | The API key secret is incomplete or the key was revoked |
| `rate_limited` or `too many requests, slow down` | Too many calls in a short time; wait and try again |
| The announcement does not appear in your own app | Connect with `messages: true` and listen for `message` events |

## Test

```sh
npm test
```

runs every function with a fake `fetch`: the passcode on every console route before any REST call, the rooms and one room with its participants, `not_found` passed on as `404`, remove, ban, mute and unmute as the exact REST calls, close and the announcement, bad input refused before any call, a watch-only staff token, and guest tokens that create nothing. No request goes to purpleUMe.

More: [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/), [concepts](https://purpleume.com/docs/concepts/).
