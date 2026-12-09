# React recipe: tell the user why the call ended

In React the end of a call is a state change: `RoomProvider` calls `onDisconnected` with a reason. This Vite + React page turns that reason into an end screen at `/ended?reason=...` with one sentence and, only where it can work, a **Rejoin** button that remounts `RoomProvider` with a new `key`. Inside the call, a reconnecting overlay keeps the tiles mounted, and `useRoomEvent('participantLeft')` shows a short notice when someone else leaves. A host can remove someone or end the call for everyone; your server sends the person a sentence first, so their end screen says why in your words. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-ended-reasons-react&project-name=recipe-call-ended-reasons-react&repository-name=recipe-call-ended-reasons-react&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the host passcode. On Vercel, Vite builds the page, the files in `api/` run as functions, and [`vercel.json`](vercel.json) sends `/call` and `/ended` to the page.

| File | What it does |
| --- | --- |
| [`src/reasons.ts`](src/reasons.ts) | The words: an end screen per `disconnected` reason, a notice per `participantLeft` reason, and the check on your server's sentence |
| [`src/App.tsx`](src/App.tsx) | The three routes (`/`, `/call`, `/ended`), `RoomProvider` with `onDisconnected`, and Rejoin with a new `key` |
| [`src/EndScreenView.tsx`](src/EndScreenView.tsx) | The end screen: title, sentence, **Rejoin** only where it can work |
| [`src/Call.tsx`](src/Call.tsx) | The call: the reconnecting overlay, the notices, your server's sentence, and the host's **Remove** and **End for everyone** |
| [`src/useLocation.ts`](src/useLocation.ts) | The address bar with the History API, so a refresh of `/ended` shows the same screen |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the host passcode, and signs a token with `message: false` |
| [`api/remove.js`](api/remove.js) | `POST /api/remove`: for hosts only, sends the person a sentence, then removes them with the REST API |
| [`api/close.js`](api/close.js) | `POST /api/close`: for hosts only, sends everyone a sentence, then closes the room |
| [`api/_lib.js`](api/_lib.js) | What the three share: seats, the host check, the request limit and the REST client |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-ended-reasons-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and join with the host passcode. Open it in two private windows (or another browser) and join the same room without one. In the host's window, type a sentence and click **Remove** on a tile: that window goes to `/ended?reason=kicked` with your sentence, and the others see "... was removed". Click **Leave** in the remaining guest window, then **Rejoin**. Click **End for everyone**. Use headphones or mute the speakers, or the windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-call-ended-reasons-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **The final reason.** `onDisconnected(reason, error)` of `RoomProvider` fires once per room. `App` navigates to `/ended?reason=<reason>`, adding `why=<error.reason>` when the error says more (`moderation`, `banned`, `spending_limit`). `endScreen` in `reasons.ts` turns that into a title, a sentence and a Rejoin decision:

   | `reason` | Screen | Rejoin |
   | --- | --- | --- |
   | `client_initiated` | You left the call (your own **Leave**, `disconnect()` of `useRoom`) | Yes |
   | `kicked` | You were removed: by a host through the REST API, or by moderation (`why=moderation`) | No |
   | `room_closed` | The call has ended for everyone | No |
   | `replaced` | You joined from another window or device | No |
   | `forbidden` | You cannot join, with the reason such as `banned` or `spending_limit` | No |
   | `unauthorized` | The token was refused; sign in again | Yes |
   | `reconnect_failed` | The connection was lost and the retries gave up | Yes |
   | anything else | The call ended, with the reason | Yes |

2. **Only the end screen unmounts the provider.** Unmounting `RoomProvider` leaves the room, so it sits above everything that may change during the call. Navigating to `/ended` is what unmounts it.
3. **Rejoin.** The button increments an attempt counter. `RoomProvider` has `key={room + ':' + attempt}`, so a new key mounts a fresh provider, which joins again. Its `getToken` asks `/api/token` with the seat of the first join, so the person comes back with the same identity. After a refresh of `/ended` the page no longer holds the seat, and the button says **Join again** instead.
4. **Retries are not an ending.** While the SDK reconnects by itself, `useRoom().state` is `reconnecting`: an overlay covers the tiles without unmounting them, and it goes when the state is `connected` again.
5. **Removing someone.** A host's **Remove** posts the room, the person's identity, the host's seat and the sentence to `/api/remove`. The function checks that the seat belongs to a `host-` identity in that room, sends the sentence to that one person with `rooms.sendMessage(room, { topic: 'end-reason', payload, to: [identity] })`, waits half a second and calls `participants.remove(room, identity)`.
6. **The sentence on the end screen.** `Call` listens with `useRoomEvent('message')` and keeps a message on the `end-reason` topic, but only one without `from`: a message from your server. The tokens have `message: false`, so participants cannot send messages, and a message with a `from` would be ignored anyway. The end screen shows that sentence instead of the default one.
7. **Ending the call.** **End for everyone** posts to `/api/close`, which sends a sentence to the whole room and calls `rooms.close(room)`. Every page goes to `/ended?reason=room_closed`.
8. **Others leaving.** `useRoomEvent('participantLeft')` comes with a `reason` (`left`, `kicked`, `banned`, `moderation`, `timeout`, `replaced`, `reconnect`), and `Call` shows a notice for six seconds.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id instead of making a new one.
- **Hosts.** Decide from your own data who may remove people in which room, and check that in `hostRequest` of `api/_lib.js` instead of the passcode.
- **Bans.** `participants.remove(room, identity, { ban: true })` keeps an identity out of the room until its current tokens expire. This sample makes a new identity at every join from the form, so a ban would not keep a person out; with your user ids as identities, and short token lifetimes, it does.
- **The half second.** Messages and the call travel on separate connections. The pause between the sentence and the removal lets the sentence arrive first; without it, the end screen falls back to the default sentence.
- **The request limit.** It is counted in memory and shared by the three functions. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE (12 characters or more) on the server to have hosts` | Set `HOST_PASSCODE`, or leave the passcode field empty to join as a guest |
| `wrong host passcode` | Type the passcode again, or leave the field empty |
| `only a host of this room may do that` | Join with the host passcode. A seat from another room does not count |
| The removed person sees the default sentence | Their messages were not open yet, or reconnecting. The removal itself worked |
| `/ended` shows a 404 on Vercel | Keep [`vercel.json`](vercel.json); it sends the page's routes to `index.html` |
| `not in the room` | The person had already left |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (room and name checks, host passcode, `message: false`, seats, the request limit), of `/api/remove` and `/api/close` with a stand-in for the REST client (the sentence before the removal, host seats only), of the words (every reason, Rejoin only where it can work, your server's sentence and nobody else's) and of the end screen. No request goes to purpleUMe.

More: [reconnection and final reasons](https://purpleume.com/docs/reconnection/), [React SDK](https://purpleume.com/docs/react-sdk/), [REST API](https://purpleume.com/docs/api/).
