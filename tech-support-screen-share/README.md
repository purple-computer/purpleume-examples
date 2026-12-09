# Remote IT support with screen sharing in React

A help desk agent and a customer on one page. The agent opens a session for a ticket and reads a six-digit code over the phone; the customer types it, picks the window that has the problem and talks through the microphone. The agent sees the window, talks the customer through it, and clicks on the picture to point: a marker appears at the same place on the customer's preview of what they share. The agent sees the screen but cannot click or type on it. When the session's room ends, a webhook writes a note on the ticket.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of these calls a month during the beta** (a customer and an agent, 720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top, and the shared screen counts as one video. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=tech-support-screen-share&project-name=tech-support-screen-share&repository-name=tech-support-screen-share&env=PURPLEUME_API_SECRET,AGENT_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20agents&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the codes, and asks for two values: your API key secret and the agents' passcode. On Vercel, Vite builds the page and the files in `api/` run as functions. Add `PURPLEUME_WEBHOOK_SECRET` later for the ticket notes.

| File | What it does |
| --- | --- |
| [`api/session.js`](api/session.js) | `POST /api/session`: an agent opens a session for a ticket: a room of its own, a six-digit code for ten minutes, and the agent's token |
| [`api/join.js`](api/join.js) | `POST /api/join`: the customer's code, taken out of the store as it is read, and a token for the agent's room |
| [`api/token.js`](api/token.js) | `POST /api/token`: a fresh token for the same seat when the SDK reconnects |
| [`api/webhooks.js`](api/webhooks.js) | `POST /api/webhooks`: verifies the signature on the raw body and writes a note on the ticket on `room.finished` |
| [`api/notes.js`](api/notes.js) | `POST /api/notes`: the ticket's notes, for agents |
| [`api/_tokens.js`](api/_tokens.js), [`api/_store.js`](api/_store.js), [`api/_lib.js`](api/_lib.js) | The grants of each side, the store (memory or Upstash Redis), seats, the passcode check and the request limit |
| [`src/Agent.tsx`](src/Agent.tsx) | The console: the code, the shared window, the pointer, the ticket's notes |
| [`src/Customer.tsx`](src/Customer.tsx) | The customer's page: Share a window, the banner with Stop sharing, the preview with the marker |
| [`src/pointer.ts`](src/pointer.ts) | Where the picture sits in its `<video>`, a click as fractions of it, and the pointer messages |
| [`src/App.tsx`](src/App.tsx) | The two forms (`/` for customers, `/#agent` for agents) and `RoomProvider` |
| [`server.mjs`](server.mjs) | For your computer and for Render: the page and the same functions |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.19 or later, a purpleUMe account, and a desktop browser on the customer's side: screen sharing is not available in mobile browsers.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/tech-support-screen-share
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose an `AGENT_PASSCODE` of 12 or more characters, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/#agent, type a ticket id such as `T-1042`, your name and the passcode, and click **Open a session**. In a private window, open http://localhost:3000, type the code and click **Start**, then **Share a window**. Click on the window in the agent's console: the marker appears in the customer's preview. Use headphones or mute the speakers, or the windows will feed back.

Without the Upstash variables, `server.mjs` keeps the codes and notes in memory. `npm run build` checks the types and writes the page to `dist/`; `npm start` serves `dist/` and the functions without Vite. The dev server's live reload uses port 4405 ([`vite.config.ts`](vite.config.ts)).

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `tech-support-screen-share/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, `AGENT_PASSCODE`, and the optional webhook secret and Upstash variables, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The Blueprint runs one instance; set the Upstash variables before you run more.

## How it works

1. **A session per ticket.** `/api/session` checks the agent, makes a room named after the ticket with random letters after it (`ticket-t-1042-<12 hex>`), and stores the room under a six-digit code for ten minutes. With Upstash, `SET NX` makes sure two sessions never get the same code.
2. **The code works once.** `/api/join` reads the code with `GETDEL` (or deletes it from memory as it reads it), so a second person typing the same code gets nothing. With a million codes, ten minutes each and 20 requests a minute per address, guessing one takes far longer than it lives.
3. **The grants.** The customer's token: `{ publish: true, subscribe: true, sources: ['screen', 'microphone'], message: false }`: a screen and a voice, the agent's voice, and no messages. The agent's: `{ publish: true, subscribe: true, sources: ['microphone'], message: true }`.
4. **A window, chosen by the customer.** **Share a window** calls `start()` of `useScreenShare()` from the click, as browsers require. The banner says who sees the screen, and **Stop sharing** works at any moment, as does the browser's own button. Screen share audio is not sent; voices go through the microphones.
5. **The pointer.** The agent's `<video>` keeps the picture's proportions, so `contentBox` works out where the picture sits inside it and `toFraction` turns a click into `{ x, y }` between 0 and 1. `send(payload, { to: [customer] })` of `useMessages('pointer')` reaches the customer only. The customer's preview has the proportions of the shared picture, so the marker goes at the same fractions, for four seconds. Only messages from an `agent-` identity count. The first message after joining can find the message connection still opening (`not_connected`); the console sends it once more.
6. **What the agent sees.** A waiting line until the customer is in, then until a window is shared; `trackUnpublished` of the screen shows **stopped sharing**, and `participantLeft` that the customer left, with the reason.
7. **The ticket note.** `api/webhooks.js` verifies the signature, counts each event id once, takes the ticket id from the room's name on `room.finished`, and stores a note with the length and the number of people. Here the note goes to the store and the log; in your help desk, add it to the ticket.

## Webhooks

The sessions work without them.

1. Deploy the app, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks`, and choose `room.finished`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again. **Show notes** in the console lists the ticket's notes.

## Before you go live

- **Your sign-in.** The passcode stands in for your help desk sign-in. Check that the agent is assigned to the ticket, and take the ticket id from your help desk rather than from the form.
- **What the customer shares.** They choose. Ask for the one window with the problem: other windows, notifications and passwords stay off the agent's screen. A whole screen shows everything on it.
- **No remote control.** The agent can point and talk, not click or type. If a ticket needs control of the computer, use a tool made for that part.
- **Notes.** They are kept for a week in Redis, or in memory until the server stops. Write them to the ticket in your help desk.
- **The request limit.** It is counted in memory. On Vercel each instance counts for itself, so add your platform's rate limiting, and set a spending limit in the dashboard.
- **IP addresses.** `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Render's does.
- **Where people join from.** Rooms run in Fremont, California. If many customers are far from there, measure with `listRegions` and `measureRtt` of `@purpleume/rtc`.
- **The secret.** Do not give it a name that starts with `VITE_`. Vite puts those values in the page's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `.env: not found` | Run `cp .env.example .env` and put the secret in it |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong agent passcode` | Check `AGENT_PASSCODE`; it needs 12 or more characters, or nobody is an agent |
| `Add an Upstash Redis database` | On Vercel the codes need Redis: add Upstash under Storage in the project, and deploy again |
| **This code is wrong, used or expired** | Codes work once, for ten minutes. Open a new session for the ticket |
| The agent sees **Waiting for a shared window** | The customer has not picked a window yet, or the browser asked them for permission to record the screen (on macOS, in System Settings) |
| `Pointer not sent` | The message connection is not open; click again |
| `device_permission_denied` | Allow the microphone for the site in the browser |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the secret of that endpoint, and that nothing in front of the server rewrites the body |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions (the agent's and customer's grants, codes that work once and expire, the passcode, the ticket, seats, the request limit), the webhook function with deliveries signed in the test (a note on the ticket, repeats, other rooms, wrong signatures and changed bodies) and the pointer (where the picture sits, clicks on the bars, who may point, bad payloads). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [webhooks](https://purpleume.com/docs/webhooks/).
