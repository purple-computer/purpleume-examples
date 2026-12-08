# Raise hand in a plain JavaScript video call

People in a call raise a hand instead of talking over each other. Each raise or lower is a small JSON message on the `hand` topic, every page keeps the same queue in the order the hands went up, and hosts lower one hand or all of them. One HTML page with the browser SDK from a CDN, and a small token function.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-raise-hand-vanilla&project-name=recipe-raise-hand-vanilla&repository-name=recipe-raise-hand-vanilla&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the host passcode. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/hands.js`](public/hands.js) | The queue: applies each `hand` message, keeps the order, and ignores host commands from anyone who is not a host |
| [`public/index.html`](public/index.html) | The page: joins with `messages: true`, sends raise, lower and hello messages, draws the queue and the badges on the tiles |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the host passcode, and signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves `public/` and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-raise-hand-vanilla
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and join with the host passcode. Open it in a private window and join without one. Click **Raise hand** in the private window: the host's queue shows the hand, with a tone and a notice. Click **Lower** next to it in the host's window. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-raise-hand-vanilla/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Who is a host.** The token function makes every identity itself: `guest-<uuid>`, or `host-<uuid>` when the passcode matches `HOST_PASSCODE`. The page cannot choose its identity, so `host-` in front of an identity can be trusted by every other page.
2. **Messages on.** The token has the `message` grant, and the page connects with `Room.connect(token, { getToken, messages: true })`. The **Raise hand** button is enabled while `room.messagesState` is `open`.
3. **Raise and lower.** The button sends `{"up":true}` or `{"up":false}` with `room.sendMessage(payload, { topic: 'hand' })`. Your own messages do not come back to you, so the page puts its own hand in the queue itself.
4. **The queue.** Every `message` event goes to `HandQueue.apply` in `hands.js`. A raise is stored with the event's `sentAt`, the time the server accepted it, so every page sorts the queue the same way. The tiles get a "Hand raised #n" badge.
5. **Host commands.** A host's **Lower** and **Lower all** send `{"lower":"<identity>"}` and `{"lowerAll":true}`. Any participant with the `message` grant can send anything on any topic, so `apply` takes these commands only when `from.identity` starts with `host-` (or when the message has no `from`: your server sent it through the REST API).
6. **Late joiners.** Messages are not stored. When the messages of a page open, the first time or again after a lost connection, the page sends `{"hello":true}`. Everyone whose hand is up answers that one person (`to: from.identity`) with `{"up":true,"since":<time>}`, and the newcomer's queue fills in the same order.
7. **Leaving.** `participantLeft` removes that person's hand.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Hosts.** One passcode for every room is enough for a demo. In your app, decide from your own data who hosts which room (the teacher of a class, the organiser of a meeting) and mint `host-` identities, or keep a list of host identities per room and send it to the pages.
- **Your own order.** Your own raise is stored with the time on your computer, everyone else's with the server's `sentAt`. On your own screen your place can differ by the difference between the clocks; the other pages agree with each other.
- **The request limit.** The limit is counted in memory. On Vercel each instance counts for itself. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE (12 characters or more) on the server to have hosts` | Set `HOST_PASSCODE`, or leave the passcode field empty to join as a guest |
| `wrong host passcode` | Type the passcode again, or leave the field empty |
| **Raise hand** stays greyed out | Messages are not open. Check that the token has `message: true` and that the page connects with `messages: true` |
| A hand shows on one page and not on another | That page was not connected to messages when the hand went up. Reload it: its hello brings the queue back |
| `too many requests, slow down` | Wait a minute; each IP address gets 10 tokens a minute |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, host passcode, the `message` grant, seats, the request limit) and of the queue (order by `sentAt`, host-only commands, answers to hello, malformed payloads). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
