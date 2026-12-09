# Always-on virtual office

Each team has a room that is always there, like a desk area in an office. The floor plan shows every team room with the people inside right now and whose microphone is on. Dropping in is one click, with the microphone and the camera off until you turn them on. Someone on the floor plan can knock: a short note to one person inside, before walking in. A tab left open leaves the room after 30 minutes without input. The app keeps no data of its own: who is where comes from purpleUMe's REST API. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 173 hours a month of a team room with eight people in it during the beta** (720p, video not moderated), and the free allowance alone about 86 hours after it. Everyone connected counts, camera on or off, so an always-on room costs the time people stay in it. If your project moderates video by default, moderation is billed on top for each camera that is on. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=virtual-office&project-name=virtual-office&repository-name=virtual-office&env=PURPLEUME_API_SECRET,OFFICE_PASSCODE,TEAMS&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20an%20office%20passcode%20of%20at%20least%2012%20characters%2C%20and%20the%20teams%2C%20comma-separated&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for your API key secret, the office passcode and the teams. No database is needed.

| File | What it does |
| --- | --- |
| [`lib/office.ts`](lib/office.ts) | The teams and their room names, the team token, the floor plan from `rooms.listAll` and `participants.list`, and knocks |
| [`app/api/floor/route.ts`](app/api/floor/route.ts) | `GET`: every team room and who is in it, shared for two seconds between the open floor plans |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: a token for the team room the person picked |
| [`app/api/knock/route.ts`](app/api/knock/route.ts) | `POST`: a note from the floor plan to one person inside a room, sent by the server |
| [`app/office.tsx`](app/office.tsx) | The floor plan, the team room with **Unmute**, **Camera on** and **Leave**, the knocks, the idle timer |
| [`lib/session.ts`](lib/session.ts) | The office sign-in with `OFFICE_PASSCODE` and a name, in a signed cookie with a random id |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/virtual-office
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `OFFICE_PASSCODE`. Change `TEAMS` if you like. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, sign in with your name and the passcode, and press **Drop in** on a team.
5. Open http://localhost:3000 in a private window and sign in with another name. Within a few seconds the floor plan shows the first person in that team. Press **Knock**: the note appears in the first window. Press **Unmute** there and the dot next to the name turns green on the floor plan. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `virtual-office/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Rooms from your teams.** `TEAMS` lists the teams; each gets the room `office-<team>` (`ROOM_PREFIX` changes the start). Nothing creates the rooms: a team room starts when the first person drops in and ends when the last one leaves, so a new team needs no setup.
2. **Who you are.** Signing in sets a signed cookie with a random id and the name typed. The id is the person's identity in every room, so the floor plan and knocks can point at one person.
3. **Drop in.** `POST /api/token` checks the cookie and the team and mints a token for that room with the person's id and name. The page joins with nothing published: **Unmute** starts the microphone (and mutes it again later), **Camera on** starts the camera.
4. **The floor plan.** `GET /api/floor` lists the project's open rooms once with `rooms.listAll`, then asks `participants.list` for each team room that has someone in it. Each person comes back with their tracks, so the floor plan shows a green dot when the microphone is published and not muted. The answer is shared for two seconds, however many floor plans are open on that server.
5. **Knock.** The person knocking is not in the room, so `POST /api/knock` sends the note from the server with `rooms.sendMessage`, on the topic `knock`, `to` that one identity. The page inside shows only knocks without `from`, which only the server can send. If the person has left, purpleUMe answers `not_found` and the knocker sees that they are gone.
6. **Idle.** The team room listens for key presses, clicks and mouse moves, and leaves after 30 minutes without any.

## Before you go live

- **Your sign-in.** Replace the passcode in `lib/session.ts` with your company sign-in (SSO, your auth library), and use the user's id from it as the identity.
- **Who may enter which room.** Here everyone signed in may drop in anywhere. Check team membership in `app/api/token/route.ts` if some rooms are private.
- **Room size.** A team larger than the room size of your plan (Free 10, Pro 25, Business 100 participants) needs several rooms.
- **Faster presence.** The floor plan polls every three seconds. With many open floor plans on many servers, keep a presence table from the `participant.joined` and `participant.left` [webhooks](https://purpleume.com/docs/webhooks/) and read that instead, with `participants.list` to rebuild it after a deploy.
- **Status.** To show "focus" or "in a meeting", keep a status per person in your database and add it to the floor plan.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set OFFICE_PASSCODE to at least 12 characters` | Set `OFFICE_PASSCODE` in `.env` or the project's environment variables |
| The floor plan is empty but people are in a room | They joined with a token for another room name; check `TEAMS` and `ROOM_PREFIX` are the same on every server |
| `they are not in that room any more` | The person left between the floor plan's refresh and the knock |
| `room_full` | The team room is at your plan's room size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests with a stand-in for the REST client: the team room names, the sign-in cookie, the token for the picked team only, the floor plan (one list of rooms, participants of the open team rooms only, microphone and camera from the tracks), the knock to one identity and its `not_found`, and `GET /healthz`. No request goes to purpleUMe.

More: [REST API](https://purpleume.com/docs/api/), [messages](https://purpleume.com/docs/messages/), [React SDK](https://purpleume.com/docs/react-sdk/).
