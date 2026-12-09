# Parent-teacher meetings in Next.js

On conference evening a teacher sees one family after another in 10-minute slots. Parents book a free slot and get a link; they open it at their time, wait on a countdown if they are early, and the page turns into the call when the slot starts. The teacher's page holds the evening's list and joins each slot's room in turn. Two minutes before the end, the server sends a warning into the room; at the end it closes the room, so the next slot starts on time. **Next** ends a meeting early and lets the next family in before their start. Each slot has its own room, and the server mints a parent's token only while their slot is open. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of one-to-one meetings a month during the beta** (about 4,100 ten-minute slots, 720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting costs nothing: the parent joins the room only when the slot opens. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=parent-teacher-meetings&project-name=parent-teacher-meetings&repository-name=parent-teacher-meetings&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20teacher&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the slots and bookings, and asks for two values: your API key secret and the teacher's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/bookings/[code]/token/route.ts`](app/api/bookings/[code]/token/route.ts) | `POST`: the parent's token, only while the slot is open, for that slot's room and until the slot's end; 409 before, 410 after |
| [`app/api/bookings/route.ts`](app/api/bookings/route.ts), [`app/api/slots/route.ts`](app/api/slots/route.ts) | The free slots, and booking one: one parent per slot, and a random code for the parent's link |
| [`app/api/bookings/[code]/route.ts`](app/api/bookings/[code]/route.ts) | What the parent's wait screen asks: the slot's times and whether it is open |
| [`lib/tick.ts`](lib/tick.ts) | The two-minute warning with `rooms.sendMessage`, closing the room at the end with `rooms.close`, and **Next** |
| [`app/api/teacher/tick/route.ts`](app/api/teacher/tick/route.ts), [`app/api/cron/tick/route.ts`](app/api/cron/tick/route.ts) | The tick, from the teacher's page every 15 seconds, or from a scheduler with `CRON_SECRET` |
| [`app/api/teacher/slots/route.ts`](app/api/teacher/slots/route.ts), [`[id]/token/route.ts`](app/api/teacher/slots/[id]/token/route.ts), [`app/api/teacher/next/route.ts`](app/api/teacher/next/route.ts) | The evening with the current and next family, adding slots, the teacher's token for one slot, **Next** |
| [`lib/slots.ts`](lib/slots.ts) | The slots: when each is open, the booking, the current and next one, the token lifetime |
| [`app/page.tsx`](app/page.tsx) | Client Component: booking a slot |
| [`app/b/[code]/parent.tsx`](app/b/[code]/parent.tsx) | Client Component: the parent's countdown, then the meeting |
| [`app/teacher/page.tsx`](app/teacher/page.tsx) | Client Component: the teacher's list, the current meeting, **Next**, and adding slots |
| [`app/meeting.tsx`](app/meeting.tsx) | The meeting for both sides: `RoomProvider`, the videos, the time left and the warning |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/parent-teacher-meetings
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `TEACHER_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/teacher and sign in with the passcode. Add slots starting a few minutes ago, so that the first one is open now.
5. In a private window, open http://localhost:3000, pick the first slot, type two names and press **Book**. Open the link it shows: the meeting starts, and the teacher's page joins the same room.
6. In another private window, book a later slot and open its link: it shows a countdown. On the teacher's page press **Next**: the first meeting ends and the second family is let in.

Use headphones or mute the speakers, or the windows will feed back. On your computer the slots are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `parent-teacher-meetings/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the slots can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **Slots.** The teacher adds back-to-back 10-minute slots from a start time; the browser turns the local time into an instant. Each slot has a random id and its own room, `ptm-<id>`. Nobody types or sees the room name.
2. **Booking.** `POST /api/bookings` claims the slot with a set-if-absent key (Redis `SET NX` when deployed), so two parents cannot book the same slot, and answers a link with a random code, `/b/<code>`. Send it to the parent by email in your app.
3. **The wait screen.** The parent's page asks `GET /api/bookings/<code>` every five seconds until the slot opens, for three hours at most, and shows the start time meanwhile. Each request has a ten-second limit.
4. **The token only while the slot is open.** `POST /api/bookings/<code>/token` answers `409` before the start and `410` after the end. While the slot is open it mints a token for the slot's room, with the identity `parent-<slot>` and a `ttl` that ends with the slot, so a reconnect after the end gets no new token. The teacher's token route does the same for the teacher.
5. **The teacher's page.** It asks for the evening every five seconds; the current slot is the first booked one that is open. The meeting is a `RoomProvider` with the slot id as its `key`, so a new slot leaves the last room and joins the next.
6. **On time.** Every 15 seconds the teacher's page posts to `/api/teacher/tick`. Two minutes before a slot's end, the tick sends `{"type":"warning"}` into the room on the topic `timer` with `rooms.sendMessage`; both pages show it, since messages from the server have no sender. At the end it closes the room with `rooms.close`, which disconnects both sides with `room_closed`. A slot nobody joined has no open room: the API answers `not_found`, which is fine.
7. **Next.** `POST /api/teacher/next` closes the current slot's room now and marks the next booked slot as opened, so that family's token route answers before their start. A family that does not come leaves the slot empty; the teacher's page moves on when the slot ends, or at **Next**.

## Before you go live

- **Your sign-in.** Replace the teacher passcode with your staff accounts, keep slots per teacher, and check in the teacher routes that the slot is theirs. Check who may book for which child.
- **The tick without the page.** While the teacher's page is open it keeps the evening on time. To close rooms when it is closed, call `GET /api/cron/tick` every minute from a scheduler with `Authorization: Bearer <CRON_SECRET>` (Render Cron Jobs, GitHub Actions, or Vercel Cron on a plan that runs it every minute).
- **Two parents.** A booking has one identity, so a second device with the same link replaces the first. For separated parents who each want to join, give each parent their own identity and link for the booking.
- **Several teachers at once.** Each slot already has its own room. Add the teacher's id to the slots and to the teacher's cookie.
- **Records.** What the school records, who may book for which child, and how long data is kept are for the school to decide.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret, the passcode or `CRON_SECRET` a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set TEACHER_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the slots need Redis: add Upstash under Storage in the project, and deploy again |
| `someone has just booked this slot` | Pick another slot |
| `your slot has not started yet` | The parent is early: the page turns into the call at the start, or when the teacher presses **Next** |
| The meeting does not end at the slot's end | The tick did not run: keep the teacher's page open, or call `GET /api/cron/tick` every minute |
| `this link is not valid` | The link is incomplete, or the slots were lost when the server restarted (memory). Set the Upstash variables |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the slots and the routes with a made-up secret and a stand-in for the REST client: one booking per slot, the parent's token refused before the start and after the end and minted while open with the room, identity, name, grants and a lifetime that ends with the slot, the two-minute warning sent once on the topic `timer`, the room closed at the end, `not_found` for a room nobody joined, **Next** closing one room and letting the next family in early, the teacher's cookie, and the cron route's secret. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/), [REST API](https://purpleume.com/docs/api/).
