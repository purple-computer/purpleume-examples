# List and close rooms from Node.js

A staff dashboard for the rooms of your project. It lists the rooms that are open now with `rooms.list`, shows who is in each with `rooms.get` and `participants.list`, and closes a room with `rooms.close`, which disconnects everyone in it at once. A call page lets you open a few rooms to look at.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Listing and closing rooms costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-rooms-rest-node&project-name=recipe-rooms-rest-node&repository-name=recipe-rooms-rest-node&env=PURPLEUME_API_SECRET,STAFF_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%20and%20a%20staff%20passcode%20of%20at%20least%2012%20characters&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for two values: your API key secret and a staff passcode. On Vercel, the pages in `public/` are static files and each file in `api/` is a function.

| File | What it does |
| --- | --- |
| [`api/rooms.js`](api/rooms.js) | `GET /api/rooms`: the open rooms (`rooms.list`); with `?room=` one room (`rooms.get`) and its participants (`participants.list`) |
| [`api/close.js`](api/close.js) | `POST /api/close`: closes a room (`rooms.close`) |
| [`lib/staff.js`](lib/staff.js) | The staff check of both: the passcode as a Bearer token, a request limit, and purpleUMe's error codes passed on |
| [`api/token.js`](api/token.js) | `POST /api/token`: a guest token for the room named on the call page |
| [`public/staff.html`](public/staff.html) | The dashboard: open rooms, who is in them and what they publish, a **Close** button, refreshed every 5 seconds |
| [`public/index.html`](public/index.html) | The call page, to open rooms |
| [`server.mjs`](server.mjs) | For your computer and for Railway: serves the pages and calls the same functions |
| [`Dockerfile`](Dockerfile), [`railway.json`](railway.json) | The container of `server.mjs` and the Railway settings |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-rooms-rest-node
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `STAFF_PASSCODE` of at least 12 characters, and start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows and join the same room in both. Use headphones or mute the speakers, or the two windows will feed back.
5. Open http://localhost:3000/staff.html, type the staff passcode and click **Show rooms**. The room is listed with the two of you. Click **Close**.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-rooms-rest-node`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set `PURPLEUME_API_SECRET`, `STAFF_PASSCODE` and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **No room is created.** The call page asks `/api/token` for a token for the room name it was given, and joins. The room starts when the first person joins with a token for that name and ends when the last one leaves; nothing is sent to purpleUMe beforehand. Your app only picks the name: naming rooms after your own records (`appt-8812`) saves a lookup table.
2. **The staff check.** The dashboard keeps the passcode in the tab and sends it as `Authorization: Bearer ...` with each request. `lib/staff.js` compares it in constant time, allows 60 requests a minute per IP address, and only then runs the function with the API key secret, which never leaves the server.
3. **The list.** `GET /api/rooms` calls `purpleume().rooms.list({ limit: 100 })`: each room has its `name`, `createdAt`, `participantCount` and `sid` (a new one each time the name is opened again). The answer carries `nextCursor` for the next page; with more than 100 open rooms, pass it back as `?cursor=` or use `rooms.listAll()`.
4. **One room.** `GET /api/rooms?room=<name>` calls `rooms.get(name)` and `participants.list(name)`. Each participant comes with their tracks, so the dashboard shows who publishes the camera and the microphone and which are muted. A room that ended in between answers `not_found`, which the function passes on as 404.
5. **Closing.** `POST /api/close` calls `rooms.close(name)`. Everyone in the room is disconnected with the reason `room_closed`; the SDK does not reconnect, and the call page says the room was closed. The dashboard's next refresh no longer lists it.

## Before you go live

- **A closed name can be opened again.** Closing ends the session in the room; anyone with a valid token for that name can join and start it again. Stop issuing tokens for a room you want closed, for example by checking an appointment's time window in `api/token.js`, and keep token lifetimes short.
- **Warn before closing.** Closing cuts everyone off in the middle of a sentence. A few minutes before, send a message to the room from the server with `rooms.sendMessage` (the page needs a `message` handler; receiving a message from the server does not need the `message` grant), and leave a grace period for calls that run over.
- **Closing on a schedule.** To close rooms when their slot ends, run the same `rooms.close` from a scheduled job: Vercel Cron, Railway's cron, or a queue's delayed job.
- **Start and end times.** For your records, take `room.started` and `room.finished` from [webhooks](https://purpleume.com/docs/webhooks/) rather than polling the list; see [recipe-webhook-dedupe](../recipe-webhook-dedupe/).
- **Your sign-in.** The passcode stands in for your staff accounts. Check a staff role with your session in `lib/staff.js`. The dashboard shows every open room of the project, so keep it to people who may see them all.
- **Personal data in names.** Room names and display names show up in the dashboard, in logs and in webhooks. Use your own ids rather than people's names.
- **IP addresses.** On Vercel the client's address comes from the platform. `server.mjs` uses the socket's address, or with `TRUST_PROXY=1` the first entry of `X-Forwarded-For`; set it only behind a proxy that writes that header itself, as Railway's does.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` or `Set STAFF_PASSCODE ...` | Add the value to `.env` or to the project's environment variables, and restart |
| `Could not list the rooms: staff passcode required` | The passcode is wrong. Reload the page and type it again |
| `No room is open` while people are in a call | They joined with a token of another project, or the call has not connected yet |
| `Could not close ...: not open` | The room had already ended |
| `Could not list the rooms: unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `too many requests, slow down` | More than 60 dashboard requests a minute from one address, for example many tabs open. Close some |
| `connection_failed` or a long wait on the call page | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions with a fake `fetch`: a guest token names the room and nothing is created at purpleUMe, the dashboard functions refuse a missing or wrong passcode before any REST call, the list, the room with its participants, 404 for a room that is not open, and closing as `DELETE /v1/rooms/<room>`. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/).
