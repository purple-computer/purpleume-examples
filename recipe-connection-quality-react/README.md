# React recipe: connection quality per participant

A Vite + React call that shows how everyone's connection is doing: a badge on a tile when a connection turns poor, a toast when your own link stays poor, a panel with everyone's quality and your round trip and packet loss, and a log of the changes. Built on [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react) and room messages.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-connection-quality-react&project-name=recipe-connection-quality-react&repository-name=recipe-connection-quality-react&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, Vite builds the page and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`src/QualityProvider.tsx`](src/QualityProvider.tsx) | Sends your own quality to the others as a room message, and keeps what each of them reported |
| [`src/quality.ts`](src/quality.ts) | The badge text, the report format, the reducer of reports, and `useLasting` |
| [`src/PoorLinkToast.tsx`](src/PoorLinkToast.tsx) | A toast once your own connection has been poor for ten seconds, with **Turn camera off** and **Dismiss** |
| [`src/ConnectionPanel.tsx`](src/ConnectionPanel.tsx) | Everyone's quality, your numbers from `useRoomStats()`, and the change log |
| [`src/Call.tsx`](src/Call.tsx), [`src/App.tsx`](src/App.tsx) | The tiles with their badges, the join form, and `RoomProvider` with messages on |
| [`api/token.js`](api/token.js) | `POST /api/token`: signs a token with the `message` grant |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same token function |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-connection-quality-react
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window and join the same room from both. Use headphones or mute the speakers, or the two windows will feed back. To see a poor connection, join from a phone on a weak mobile signal, or slow the network down with a tool of your operating system.

`npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the function without Vite.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-connection-quality-react/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **Your own quality.** The SDK measures your connection every few seconds and sets `connectionQuality` of your own participant to `excellent`, `good`, `poor` or `lost`; the `connectionQuality` event reports each change. `useLocalParticipant()` and `useParticipants()` carry it, so your tile and the toast read it from there.
2. **Everyone else's.** Each page measures only its own connection, so `QualityProvider` tells the others: it sends `{"quality":"good"}` on the `quality` topic with `room.sendMessage` whenever your quality changes, to a newcomer directly on `participantJoined`, and again every 15 seconds for anyone who missed it. Received reports are kept by the sender's identity, taken from `from`, which the server sets: a page can only report for itself.
3. **Tiles.** A tile shows **Poor connection** or **Connection lost** and nothing while the connection is fine, so a healthy call stays clean. The reports live in one reducer; a report with the same value as before keeps the same state, so heartbeats do not redraw anything. Someone who leaves is removed on `participantLeft`.
4. **The toast.** `useLasting(bad, 10000)` turns true once your own quality has stayed `poor` or `lost` for ten seconds, so a short dip shows nothing. **Turn camera off** stops sending video, which is the largest part of what you send. **Dismiss** hides it until the next time the connection turns poor.
5. **The panel.** `useRoomStats(2000)` summarises `room.getStats()` every two seconds: round trip, packet loss, bitrates and whether media goes over UDP, TCP or a relay. The log adds a line for every quality change (yours from the event, the others from their reports), every `reconnecting` and `reconnected`, and every departure with its reason.

## Before you go live

- **Keep a log for support.** When someone writes in after a bad call, the changes tell you whether the trouble was one person's network or everyone's. Post the log entries to your backend in batches (and with `navigator.sendBeacon` when the page is hidden), tied to the room and the identity, and decide how long you keep them.
- **A lost connection cannot report.** A page that has lost its connection cannot send its report either, so the others keep its last value until it comes back or `participantLeft` arrives.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Check your sign-in there, decide whether this user may enter this room, and take the identity from your user id.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| The others stay at **no report yet** | Messages are not open: check `options={{ messages: true }}` on `RoomProvider` and `message: true` in the grants |
| The path says `relay` | Media goes through a TURN relay because UDP to purpleUMe is blocked; expect a longer round trip |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token function (the `message` grant, seats, the request limit), of the report format and reducer, of `QualityProvider` (what it sends and when, which reports it keeps), of the toast (ten seconds, a short dip, dismiss) and of the panel (qualities, numbers, the log). No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [reconnection](https://purpleume.com/docs/reconnection/).
