# React recipe: raise hand

A Vite + React call where people raise a hand instead of talking over each other. Each raise or lower is a small JSON message on the `hand` topic, a reducer keeps the same queue on every page in the order the hands went up, and hosts lower one hand or all of them. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and room messages.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-raise-hand-react&project-name=recipe-raise-hand-react&repository-name=recipe-raise-hand-react&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and the host passcode. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/useHands.ts`](src/useHands.ts) | The hook: sends raise, lower and hello on the `hand` topic, feeds every `message` event into the reducer, answers newcomers, drops the hands of people who leave |
| [`src/hands.ts`](src/hands.ts) | The message format and the reducer: the order by `sentAt`, and host commands taken only from hosts |
| [`src/HandPanel.tsx`](src/HandPanel.tsx) | The queue, with **Lower** and **Lower all** for hosts |
| [`src/Call.tsx`](src/Call.tsx), [`src/App.tsx`](src/App.tsx) | The tiles with a "Hand raised #n" badge, the **Raise hand** button, the join form with the host passcode, and `RoomProvider` with messages on |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room, the name and the host passcode, and signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-raise-hand-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and join with the host passcode. Open it in a private window and join the same room without one. Click **Raise hand** in the private window: the host's queue shows the hand and the tile gets a badge. Click **Lower** next to it in the host's window. Use headphones or mute the speakers, or the two windows will feed back.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-raise-hand-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Who is a host.** The token function makes every identity itself: `guest-<uuid>`, or `host-<uuid>` when the passcode matches `HOST_PASSCODE`. The page cannot choose its identity, so `host-` in front of an identity can be trusted by every other page.
2. **Messages on.** The token has the `message` grant, and `RoomProvider` gets `options={{ messages: true }}`. `useMessages('hand')` gives `send` and `canSend`; the **Raise hand** button is enabled while `canSend` is true.
3. **Raise and lower.** The button sends `{"up":true}` or `{"up":false}`. Your own messages do not come back to you, so the hook puts your own hand in the queue itself.
4. **The queue.** `useRoomEvent('message', ...)` passes every `hand` message to `handsReducer` in `hands.ts`. A raise is stored with the event's `sentAt`, the time the server accepted it, so every page sorts the queue the same way. The reducer returns the same array when nothing changed, so React skips the render.
5. **Host commands.** A host's **Lower** and **Lower all** send `{"lower":"<identity>"}` and `{"lowerAll":true}`. Any participant with the `message` grant can send anything on any topic, so the reducer takes these commands only when `from.identity` starts with `host-` (or when the message has no `from`: your server sent it through the REST API).
6. **Late joiners.** Messages are not stored. Each time the messages of a page open, the first time or again after a lost connection, the hook sends `{"hello":true}`. Everyone whose hand is up answers that one person with `send(payload, { to: from.identity })` and `{"up":true,"since":<time>}`, and the newcomer's queue fills in the same order.
7. **Leaving.** `useRoomEvent('participantLeft', ...)` removes that person's hand.

## Before you go live

- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **Hosts.** One passcode for every room is enough for a demo. In your app, decide from your own data who hosts which room (the teacher of a class, the organiser of a meeting) and mint `host-` identities for them.
- **Your own order.** Your own raise is stored with the time on your computer, everyone else's with the server's `sentAt`. On your own screen your place can differ by the difference between the clocks; the other pages agree with each other.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE (12 characters or more) on the server to have hosts` | Set `HOST_PASSCODE`, or leave the passcode field empty to join as a guest |
| `wrong host passcode` | Type the passcode again, or leave the field empty |
| **Raise hand** stays greyed out | Messages are not open: check `options={{ messages: true }}` on `RoomProvider` and `message: true` in the grants |
| A hand shows on one page and not on another | That page was not connected to messages when the hand went up. Reload it: its hello brings the queue back |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the host passcode, the `message` grant, seats, the request limit), of the reducer (order by `sentAt`, host-only commands, answers to hello within a day, malformed payloads) and of `useHands` with the panel (hello on open, raise and lower, answers only to the newcomer, Lower for hosts only, names as text). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/).
