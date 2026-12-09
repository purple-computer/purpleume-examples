# Office hours: a queue with one-to-one video in Next.js

During office hours, students get in line with a one-line question and wait on a page that shows their place. The teacher sees the line, presses **Next**, and the first student is called into a one-to-one room for that conversation alone. The queue is the app's own state: the server mints a student's token only once the teacher has called them, so nobody waiting can enter early. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of one-to-one conversations a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting in line costs nothing: students join a room only when called. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=office-hours&project-name=office-hours&repository-name=office-hours&env=PURPLEUME_API_SECRET,TEACHER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20teacher&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the queue, and asks for two values: your API key secret and the teacher's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/queue/me/token/route.ts`](app/api/queue/me/token/route.ts) | `POST`: a token for the student's conversation room, only once the teacher has called them; 409 while they wait |
| [`app/api/teacher/next/route.ts`](app/api/teacher/next/route.ts) | `POST`: ends the current conversation and calls the first student into a new room |
| [`app/api/teacher/end/route.ts`](app/api/teacher/end/route.ts), [`lib/conversation.ts`](lib/conversation.ts) | Ending a conversation: the entry first, then `rooms.close`, which disconnects both sides |
| [`app/api/teacher/token/route.ts`](app/api/teacher/token/route.ts) | `POST`: the teacher's token for the current conversation |
| [`app/api/queue/route.ts`](app/api/queue/route.ts), [`app/api/queue/me/route.ts`](app/api/queue/me/route.ts) | Getting in line, the place in line (asked every few seconds), leaving |
| [`app/page.tsx`](app/page.tsx) | Client Component: the student's page, from the form to the call |
| [`app/teacher/page.tsx`](app/teacher/page.tsx) | Client Component: the teacher's page with the line, the time used, **Next**, **End**, the call and who was helped |
| [`app/call.tsx`](app/call.tsx) | The one-to-one call with camera, microphone and screen share |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | The queue: in memory on your computer, in Redis when it is deployed |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/office-hours
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `TEACHER_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/teacher and sign in with the passcode.
5. In two private windows (or other browsers), open http://localhost:3000, type a name and a question, and press **Get in line**. Each page shows its place.
6. On the teacher's page press **Next**. The first student's page says it is their turn; press **Join the call** there. Press **Next** again: that conversation ends and the second student is called.

Use headphones or mute the speakers, or the windows will feed back. On your computer the queue is kept in memory, so it is gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `office-hours/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the queue can stay in memory, but it is lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep it.

## How it works

1. **Getting in line.** `POST /api/queue` stores the name, the question and a random entry id, and puts the entry id in a signed, HTTP-only cookie. The student's page asks `GET /api/queue/me` every three seconds for its place.
2. **The waiting room is a check.** The way to keep someone out of a room is to give them no token: `POST /api/queue/me/token` answers 409 until the teacher has called the student, and only then mints a token for the room of that conversation.
3. **Next.** `POST /api/teacher/next` ends the current conversation, takes the first student in line (Redis `LPOP`, so two teacher tabs cannot call the same student twice), marks them called and gives the conversation a new room name, `oh-<uuid>`. Nobody types or sees that name.
4. **Your turn.** The student's next poll says `called`: the page plays a short sound and shows **Join the call**. The click mounts `RoomProvider`, whose `getToken` asks the token route; the teacher's page joins the same room with its own token.
5. **The call.** Camera and microphone start when the room is connected; either side can share a screen, which is shown large. The tokens allow `camera`, `microphone` and `screen`, with messages turned off.
6. **Ending.** **End** or the next **Next** removes the entry first, so the student gets no new token, then closes the room with `rooms.close` from the REST API. Both pages are disconnected with `room_closed`; the student's page thanks them. If both had already left, the room had ended by itself and the API answers `not_found`, which is fine.
7. **The teacher's notes.** The teacher's page shows the minutes used against a ten-minute slot, and a list of who was helped, when and for how long.

## Before you go live

- **Your sign-in.** Replace the teacher passcode with your staff accounts, and give students an account or a course link if office hours are not open to anyone. Keep the rule that the server makes the entry id and the room.
- **Several teachers.** This example has one line and one teacher. For several, keep a line per teacher (or per course) and put the teacher's id in the keys.
- **A student who does not come.** A called student who never presses **Join the call** keeps the teacher waiting until **Next**. Add a deadline if that matters: for example, put them back one place after a minute.
- **Room size.** One-to-one rooms fit every plan. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set TEACHER_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage in the project, and deploy again |
| `it is not your turn yet` | The student is still waiting; the teacher has to press **Next** |
| `your conversation has ended` | The teacher pressed **End** or **Next**. Press **Ask another question** to get in line again |
| The line is empty after a restart | On your computer the queue is in memory. Set the Upstash variables to keep it |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the queue, in memory and in the Redis store against an in-memory stand-in for Redis (order, places, leaving, finishing and the helped list), and of the routes with a stand-in for the REST client (no token while waiting, the token's room and grants once called, Next closing the room, `not_found`, teacher-only routes, a forged cookie, one place per browser). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/).
