# Study together: camera-on, microphone-off rooms in Next.js

Study-with-me rooms: people pick a room, turn on their camera and study next to others. Nobody's microphone is on, because the token allows the camera and nothing else, so purpleUMe refuses a microphone whatever the page does. A shared Pomodoro timer tells the whole room when to focus and when to take a break; it travels between the pages as room messages, and a small chat opens during breaks. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react). It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 230 hours of a six-person study room a month during the beta** (720p, video not moderated), and the free allowance alone about 115 hours after it. Each person in a room counts. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=study-together&project-name=study-together&repository-name=study-together&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/rooms/[id]/token/route.ts`](app/api/rooms/[id]/token/route.ts) | `POST`: a token for a room on the list with `sources: ['camera']` and the message grant, and the goal line in the metadata |
| [`app/rooms/[id]/study-room.tsx`](app/rooms/[id]/study-room.tsx) | Client Component: the camera tiles with each goal, the shared timer over messages, the break chat |
| [`lib/timer.ts`](lib/timer.ts) | The timer: phase from a start time, the messages that carry it, and who answers a newcomer |
| [`lib/rooms.ts`](lib/rooms.ts) | The study rooms and their purpleUMe room names |
| [`app/page.tsx`](app/page.tsx) | Server Component: the rooms with how many people study in each, from the REST API |
| [`app/api/session/route.ts`](app/api/session/route.ts), [`lib/session.ts`](lib/session.ts) | A name and a goal line in a signed cookie, in place of your sign-in |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/study-together
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, type a name and what you are working on, open **Quiet library** and press **Join with my camera**. Press **Start 25/5**.
5. Do the same in a private window (or another browser). The second page shows the same countdown as the first. Press **Stop the timer**: the chat opens on both pages.

The page never asks for the microphone.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `study-together/render.yaml`. Render asks for the secret, builds the app and checks `GET /healthz`.

## How it works

1. **Silence from the token.** `POST /api/rooms/<id>/token` mints with `grants: { publish: true, subscribe: true, sources: ['camera'], message: true }`. A page that calls `publishMicrophone()` or `publishScreen()` with it gets `forbidden` from purpleUMe, so the room stays quiet without trusting the page.
2. **Which rooms.** The token route mints only for ids in [`lib/rooms.ts`](lib/rooms.ts); the room is `study-<id>`. The identity is made by the server and kept with the name and the goal in a signed, HTTP-only cookie. The goal goes into the token's `metadata`, so every page shows it under the tile without a message.
3. **Who is studying.** The home page lists the active rooms with `rooms.listAll()` from the REST API and shows `participantCount` for each study room. A room that nobody is in is not listed, since a room ends when the last person leaves.
4. **The timer is a start time.** The state is `{ focus, rest, startedAt }`; every page computes the phase and the countdown from it. **Start** sends it to everyone with the topic `timer` as `{ action: 'start', focus, rest, elapsedMs }`: the time since it started, not a clock time, so the computers' clocks do not have to agree.
5. **Joining mid-session.** Once its messages are open (`messagesState`), a new page sends a `timer-sync` message. The three participants with the smallest identities among those already there answer with the state, sent `to` the newcomer alone. Three, not one, because a participant whose page closed without leaving stays listed for a while and would never answer.
6. **Checking what arrives.** Anyone in the room can send messages, so the page reads only messages from participants and checks every timer message (lengths between 1 and 120 minutes, a plausible elapsed time) before using it.
7. **The break chat.** Messages with the topic `chat` through `useMessages('chat')`. The input is disabled while the phase is focus.

## Before you go live

- **Your sign-in.** Replace the name cookie with your accounts and keep the rule that the server makes the identity. With accounts, you can keep each person's study log from the `participant.joined` and `participant.left` webhooks.
- **Who controls the timer.** Anyone in a room can start or stop it, which suits small rooms of people who know each other. For public rooms, give the timer to a host, or run it on your server and send it with the REST API's messages, which arrive without a sender that a participant could imitate.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. A full room answers `limit_exceeded`, and the page says so. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Do not give the API key secret a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| The counts on the home page are missing | The REST call failed; the server's log says why. Check the secret |
| A new page shows no timer while others do | It joined while its messages were not yet open. Leave and join again, or start the timer again |
| `This room is full right now` | The room is full for your plan. Try another room |
| `device_permission_denied` | Allow the camera for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token route (camera-only grants, the goal in the metadata, rooms not on the list, no cookie or a forged one) and of the timer (phases and rounds, two pages with different clocks agreeing, rejected messages, who answers a newcomer). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
