# Tell people why a call ended, in plain JavaScript

A call that just stops leaves people wondering whether they did something wrong. This page turns the reason the browser SDK gives into an end screen with one sentence and, only where it can work, a **Rejoin** button. A host can remove someone or end the call for everyone; your server sends the person a sentence first, so their end screen says why in your words. The others see a short line for each person who leaves. One HTML page with the browser SDK from a CDN, and three small functions.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-ended-reasons-vanilla&project-name=recipe-call-ended-reasons-vanilla&repository-name=recipe-call-ended-reasons-vanilla&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the host passcode. On Vercel, `public/` is served as static files and the files in `api/` run as functions.

| File | What it does |
| --- | --- |
| [`public/reasons.js`](public/reasons.js) | The words: an end screen per `disconnected` reason, a line per `participantLeft` reason, and the check on your server's sentence |
| [`public/index.html`](public/index.html) | The page: the call, the reconnecting banner, the end screen, and the host's **Remove** and **End for everyone** buttons |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the host passcode, and signs a token with `@purpleume/server` |
| [`api/remove.js`](api/remove.js) | `POST /api/remove`: for hosts only, sends the person a sentence, then removes them with the REST API |
| [`api/close.js`](api/close.js) | `POST /api/close`: for hosts only, sends everyone a sentence, then closes the room |
| [`api/host.js`](api/host.js) | What the two share: the host check and the REST client |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same functions, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-ended-reasons-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and join with the host passcode. Open it in two private windows (or another browser) and join without one. In the host's window, type a sentence and click **Remove** on a tile: that window shows "You were removed from the call" with your sentence, and the other shows "... was removed". Click **Leave** in the remaining guest window, then **Rejoin**. Click **End for everyone**. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-call-ended-reasons-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The final reason.** `disconnected` fires once per room with a `reason`. `endScreen` in `reasons.js` turns it into a title, a sentence and a Rejoin decision:

   | `reason` | Screen | Rejoin |
   | --- | --- | --- |
   | `client_initiated` | You left the call (your own **Leave**, `room.disconnect()`) | Yes |
   | `kicked` | You were removed: by a host through the REST API, or by moderation (`error.reason` is `moderation`) | No |
   | `room_closed` | The call has ended for everyone | No |
   | `replaced` | You joined from another window or device | No |
   | `forbidden` | You cannot join, with `error.reason` such as `banned` or `spending_limit` | No |
   | `unauthorized` | The token was refused; sign in again | Yes |
   | `reconnect_failed` | The connection was lost and the retries gave up | Yes |
   | anything else | The call ended, with the reason | Yes |

2. **Retries are not an ending.** While the SDK reconnects by itself, `reconnecting` shows a banner over the call and `reconnected` hides it. Only `disconnected` shows the end screen.
3. **Removing someone.** A host's **Remove** posts the room, the person's identity, the host's seat and the sentence to `/api/remove`. The function checks that the seat belongs to a `host-` identity in that room, sends the sentence to that one person with `client.rooms.sendMessage(room, { topic: 'end-reason', payload, to: [identity] })`, waits half a second and calls `client.participants.remove(room, identity)`.
4. **The sentence on the end screen.** The page connects with `messages: true` and keeps a message on the `end-reason` topic, but only one without `from`: a message from your server. A participant can send anything on any topic, so a message with a `from` is ignored. When `disconnected` comes with `kicked` or `room_closed`, the end screen shows that sentence instead of the default one.
5. **Ending the call.** **End for everyone** posts to `/api/close`, which sends a sentence to the whole room and calls `client.rooms.close(room)`. Every page gets `disconnected` with `room_closed`. The room ends when it is closed and starts again when somebody joins it.
6. **Others leaving.** `participantLeft` comes with a `reason` (`left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced`, `reconnect`), and the page shows a short line for it.
7. **Who is a host.** The token function makes every identity: `guest-<uuid>`, or `host-<uuid>` when the passcode matches `HOST_PASSCODE`. It also returns a seat, an HMAC of the identity and the room. `/api/remove` and `/api/close` take the seat as proof, so only a page that joined with the passcode can use them.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Hosts.** Decide from your own data who may remove people in which room, and check that in `api/host.js` instead of the passcode.
- **Bans.** `participants.remove(room, identity, { ban: true })` keeps an identity out of the room until its current tokens expire. This sample makes a new identity at every join, so a ban would not keep a person out; with your user ids as identities, and short token lifetimes, it does. Your token function should also refuse tokens to people you have banned.
- **The half second.** Messages and the call travel on separate connections. The pause between the sentence and the removal lets the sentence arrive first; without it, the end screen falls back to the default sentence.
- **The request limit.** The limit is counted in memory and shared by the three functions. On Vercel each instance counts for itself. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE (12 characters or more) on the server to have hosts` | Set `HOST_PASSCODE`, or leave the passcode field empty to join as a guest |
| `wrong host passcode` | Type the passcode again, or leave the field empty |
| `only a host of this room may do that` | Join with the host passcode. A seat from another room does not count |
| The removed person sees the default sentence | Their messages were not open yet, or reconnecting. The removal itself worked |
| `not in the room` | The person had already left |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 requests a minute |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, host passcode, the `message` grant, seats, the request limit), of the words (every reason, Rejoin only where it can work, your server's sentence and nobody else's), and of `/api/remove` and `/api/close` with a stand-in for the REST client (the sentence before the removal, host seats only). No request goes to purpleUMe.

More: [reconnection and final reasons](https://purpleume.com/docs/reconnection/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/).
