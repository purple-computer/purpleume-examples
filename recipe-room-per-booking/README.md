# Next.js recipe: a room per booking

Tutors, coaches and consultants sell time slots, and each slot needs a call that only the two people booked can enter, and only around the booked time. In this Next.js App Router app, each booking's room name is made from the booking id, the token route refuses tokens outside the window (from ten minutes before the start until the end) and to anyone not on the booking, and the room is closed through the purpleUMe REST API when the slot is over. Webhooks record when each side was actually there. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-room-per-booking&project-name=recipe-room-per-booking&repository-name=recipe-room-per-booking&env=PURPLEUME_API_SECRET,CRON_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%2016%20or%20more%20random%20characters%20for%20the%20cron%20route&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret and a cron secret, and adds an Upstash Redis database for the bookings (on Vercel each request may run in a new instance, so memory does not hold them).

| File | What it does |
| --- | --- |
| [`app/api/bookings/[id]/token/route.ts`](app/api/bookings/[id]/token/route.ts) | `POST`: the session, the booking, the time window, then a token for `booking-<id>` whose ttl ends with the slot |
| [`lib/bookings.ts`](lib/bookings.ts) | Bookings (your data): the room name, the window, closing ended rooms, and attendance from the webhooks |
| [`app/api/cron/close/route.ts`](app/api/cron/close/route.ts) | `GET`: closes the rooms of ended bookings with `rooms.close`; protected by `CRON_SECRET` |
| [`instrumentation.ts`](instrumentation.ts) | On a server that keeps running (your computer, Render): the same closing every 30 seconds |
| [`app/api/bookings/[id]/route.ts`](app/api/bookings/[id]/route.ts) | `GET`: the window and the attendance for the page, and closing ended rooms after answering |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | `participant.joined` and `participant.left`, verified on the raw body and de-duplicated, into the booking |
| [`app/bookings/[id]/booking-room.tsx`](app/bookings/[id]/booking-room.tsx) | The booking page: countdown, **Join the call** while the window is open, the call, and who was there |
| [`app/api/bookings/route.ts`](app/api/bookings/route.ts), [`app/booking-form.tsx`](app/booking-form.tsx) | A client books the tutor |
| [`lib/session.ts`](lib/session.ts), [`app/api/session/route.ts`](app/api/session/route.ts) | The demo sign-in: **Sign in as** the tutor or one of two clients, in a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`vercel.json`](vercel.json), [`render.yaml`](render.yaml) | The cron job on Vercel, and the Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-room-per-booking
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and sign in as **Ana**. Book Tess starting **now** for **2 minutes (to try it)**, and join the call. In a private window, sign in as **Tess**, open the booking and join. When the two minutes are over, the room is closed within half a minute and both pages say so. Use headphones or mute the speakers, or the windows will feed back.
5. Book a slot for tomorrow: **Join the call** stays disabled with a countdown, and the token route answers 403. Sign in as **Bo**: Ana's bookings answer 404.

Without Upstash, the bookings live in the memory of the server and are lost on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-room-per-booking/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. The server closes ended rooms by itself.

## How it works

1. **The room comes from the booking.** A booking's room is `booking-<booking id>`, and a person's identity is `user-<user id>`. The browser sends only the booking id; the token route takes the room from the booking.
2. **The token route decides.** `POST /api/bookings/<id>/token` reads the session, loads the booking, answers 404 to anyone who is neither its host nor its client, 403 before the window opens and 410 after the end. Otherwise it mints a token with `AccessToken.mint` whose `ttl` is the time left until the end of the slot (at least 60 seconds, the shortest a token can be). The disabled button on the page is a hint; the check is here.
3. **Reconnects are checked again.** The page joins with `RoomProvider getToken={...}` pointing at the same route, so a reconnect after the end gets no token.
4. **Closing at the end time.** `closeEnded` finds bookings whose end has passed and calls `rooms.close(room)`, which disconnects everyone with `room_closed`. A `not_found` answer means the room was empty. It runs in three places: the cron route (Vercel Cron, or any scheduler), a 30-second timer when the server keeps running (`instrumentation.ts`), and after each status request of the booking page, which asks every 15 seconds.
5. **Who was there.** With a webhook endpoint, `participant.joined` and `participant.left` for `booking-` rooms are verified on the raw body (`request.text()`), de-duplicated on the event id, and merged per connection, so repeats and any order give the same result. The page shows each side's first join, last leave and minutes in the room.
6. **Time zones.** The server stores UTC milliseconds and compares them with its own clock. The page turns them into the viewer's time zone for display only.

## Webhooks

The attendance record is optional; bookings work without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **The cron schedule.** `vercel.json` runs the cron route once a day, which the Vercel Hobby plan allows; the booking pages close rooms on time while someone has them open. On Vercel Pro, change the schedule to `* * * * *`. Elsewhere, call `GET /api/cron/close` every minute with `Authorization: Bearer <CRON_SECRET>`.
- **CRON_SECRET.** Set it in production, so outsiders cannot make your server call the API.
- **Overtime.** The room closes at the end time. To allow overtime, extend the booking's `endsAt` first; the closing job and the token route read the new value.
- **Your sign-in and data.** Replace `lib/session.ts`, `lib/current-user.ts` and `/api/session` with your auth library, and `lib/bookings.ts` with your database. Keep the window check in the token route.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `The call opens ten minutes before the start.` | Wait for the countdown; the window is checked on the server |
| `This booking has ended.` | The slot is over; book a new one |
| The room stays open after the end on Vercel | The daily cron is the backstop on Hobby; keep a booking page open, or run the cron route every minute |
| "Who was there" stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token route (host and client, outsiders, the window before, during and after, the ttl that ends with the slot), of booking, of closing ended rooms with a stand-in for the REST client (once, `not_found`, retries, `CRON_SECRET`), and of the webhook (signature, duplicates, a `left` before its `joined`, other rooms). No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
