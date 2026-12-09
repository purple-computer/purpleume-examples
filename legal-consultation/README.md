# Online legal consultation: a private room per appointment, in Next.js

A client chooses a practice area, a lawyer and a half hour, describes the matter in a few lines, and sends the request. The firm reviews it (your conflict check goes here) and confirms or declines it. At the appointed time the client and the lawyer open the appointment page, check their camera, and meet in a room that exists for that appointment alone; either can share a screen to go through a draft or show a document, and the lawyer ends the consultation. The firm's page shows the coming appointments and whether each side has joined. The server mints tokens only for the appointment's client and its lawyer, only from ten minutes before the start until the end of the slot, and closes the room afterwards. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person consultations a month during the beta** (720p, video not moderated), about 1,380 half-hour appointments, and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=legal-consultation&project-name=legal-consultation&repository-name=legal-consultation&env=PURPLEUME_API_SECRET,FIRM_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20firm&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the appointments, and asks for two values: your API key secret and the firm's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/appointments/[id]/token/route.ts`](app/api/appointments/[id]/token/route.ts) | `POST`: a token for the appointment's room, only for its client and its lawyer, once confirmed, and only around its time |
| [`lib/firm.ts`](lib/firm.ts) | The lawyers, the free slots, booking, the review, the time window, and who is a party to an appointment |
| [`app/api/appointments/route.ts`](app/api/appointments/route.ts), [`app/api/slots/route.ts`](app/api/slots/route.ts), [`app/api/client/route.ts`](app/api/client/route.ts) | Booking a slot (pending review), the client's appointments, a lawyer's free slots, the client's sign-in |
| [`app/api/firm/review/route.ts`](app/api/firm/review/route.ts) | The firm confirms or declines a pending appointment |
| [`app/api/firm/today/route.ts`](app/api/firm/today/route.ts) | The requests to review and the next day's appointments, with who is in each room (`participants.listAll`); ends the appointments whose slot is over |
| [`app/api/appointments/[id]/end/route.ts`](app/api/appointments/[id]/end/route.ts), [`lib/close.ts`](lib/close.ts) | Ending: the status first, then `rooms.close`, which disconnects both sides |
| [`app/page.tsx`](app/page.tsx) | Client Component: the booking form and the client's appointments |
| [`app/a/[id]/page.tsx`](app/a/[id]/page.tsx) | Client Component: the appointment page with the device check, the consultation and, for the lawyer, **End the consultation** |
| [`app/firm/page.tsx`](app/firm/page.tsx) | Client Component: the firm's review list and the coming appointments with who has joined |
| [`app/call.tsx`](app/call.tsx) | The call with camera, microphone and screen share |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/legal-consultation
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `FIRM_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. In a private window, open http://localhost:3000, type a name, choose **Employment**, keep the first time offered (the current half hour), describe a matter and press **Request the appointment**.
5. In a normal window, open http://localhost:3000/firm, choose **Adaeze Okafor** and sign in with the passcode. Press **Confirm** next to the request.
6. In the private window, press **Open the appointment**, then **Join the consultation**. In the firm's window press **Open** next to the appointment and join too. The firm's page shows both as joined. Press **End the consultation** to finish.

Use headphones or mute the speakers, or the windows will feed back. On your computer the appointments are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `legal-consultation/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the appointments can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **Booking.** `GET /api/slots` lists the lawyer's free half hours for the next three days, from the current one. `POST /api/appointments` checks that the lawyer practises in the area and the slot is still free, and stores the appointment as `pending`, tied to the client's signed-in id.
2. **Review.** The firm's page lists pending requests with the client's name and matter. **Confirm** or **Decline** is the place for your conflict check. A declined slot is free again.
3. **A room per appointment.** Each appointment gets a random room name, `consult-<32 hex characters>`, made when it is booked. It reveals nothing about the client or the matter, and nobody types or sees it. Identities are `client-<uuid>` and `lawyer-<id>`, also without names; the display name travels in the token's `name`.
4. **Who gets a token.** `POST /api/appointments/<id>/token` answers 404 to anyone who is not the appointment's client or lawyer, 409 until it is confirmed (and after it ended), 425 earlier than ten minutes before the start, and 410 after the end of the slot. Only then it mints a token for the room, with `camera`, `microphone` and `screen`, valid for five minutes to join.
5. **The appointment page.** A device check shows the camera before joining, without sending anything. **Join the consultation** mounts `RoomProvider`; camera and microphone start when the room is connected, and either side can share a screen, which is shown large.
6. **Who is in the room.** The firm's page asks `GET /api/firm/today` every five seconds, which lists each open room's participants with `participants.listAll` from the REST API: whether the client and the lawyer have joined, and anyone else (there should be nobody).
7. **Ending.** **End the consultation** (lawyer only) marks the appointment `ended` first, so nobody gets a new token, then closes the room with `rooms.close`; both pages are disconnected with `room_closed`. The firm's page also ends every appointment whose slot is over the same way.

## Before you go live

- **Your sign-in.** Replace the client name form with client accounts (with a verified email), and the firm passcode with an account per lawyer and staff member. Keep the rule that the token route reads who the visitor is from the session, never from the request body.
- **Notify the client.** Send the confirmation by email with a link to the appointment page, never with a token. The client opens it signed in.
- **Your hours.** The slots here run around the clock. Limit them to each lawyer's hours and time zone, and add the lawyers' calendars.
- **Intake answers and notes.** Keep the matter description and any notes in your own storage with access limited to the firm. Do not put client names or matter details in room names or identities, which appear in webhooks and logs.
- **Recording.** purpleUMe does not record the call. Decide whether the firm keeps a record, and what the client is told, before the first appointment.
- **Ending on time.** The slot's end is enforced when the firm's page refreshes. Run [`endOverdue`](lib/close.ts) from a scheduled job (Vercel Cron, for example) so it happens with nobody watching.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set FIRM_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the appointments need Redis: add Upstash under Storage in the project, and deploy again |
| `no such appointment` | The page is open in a browser that is not signed in as the appointment's client or lawyer |
| `this appointment is pending` | The firm has not confirmed it yet |
| `The room opens 10 minutes before the start` | Wait; the page checks again every few seconds |
| `this appointment is over` | The slot has ended; book another one |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a stand-in for the REST client: tokens only for the appointment's client and lawyer (not another client, not another lawyer of the firm), only once confirmed and inside the time window, the token's room and grants, a slot booked twice, a lawyer outside the area, a declined slot freed, ending by the appointment's lawyer only, the end of the slot closing the room, the presence of each side and of strangers from the participant list, and firm-only routes with a forged cookie. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [concepts](https://purpleume.com/docs/concepts/).
