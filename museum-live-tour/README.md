# Live museum tour: a guide with a phone camera, visitors who watch and ask, in Next.js

A museum guide walks the galleries with a phone, streaming the back camera and the microphone from the phone browser. Ticket holders at home enter the code from their booking and watch the paintings up close. They type questions, which go to the guide only; when a question is better asked aloud, the guide presses **Invite to speak**, and that visitor can use the microphone for the rest of the tour while everyone else stays a listener. The museum's staff page creates the tours with their ticket codes and shows how many visitors came, counted from webhooks. The ticket decides the token: watch and ask, or, once invited, speak. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 55 one-hour tours with 24 visitors a month during the beta** (25 people in the room, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 after it. Every visitor is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=museum-live-tour&project-name=museum-live-tour&repository-name=museum-live-tour&env=PURPLEUME_API_SECRET,GUIDE_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20guides&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the tours, the tickets and the attendance, and asks for two values: your API key secret and the guides' passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/tours/[id]/token/route.ts`](app/api/tours/[id]/token/route.ts) | `POST`: the guide's token (camera, microphone), a ticket holder's (watch, send questions) or an invited visitor's (the microphone too) |
| [`app/api/guide/invite/route.ts`](app/api/guide/invite/route.ts) | The guide invites a visitor to speak: noted on the server, and a message from the server to that visitor only |
| [`app/api/tickets/route.ts`](app/api/tickets/route.ts) | A ticket holder signs in with the ticket code |
| [`app/api/guide/tours/route.ts`](app/api/guide/tours/route.ts), [`lib/tours.ts`](lib/tours.ts) | Tours with their ticket codes, the invited visitors, the attendance |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | `participant.joined`: each visitor of a tour counted once |
| [`app/api/tours/[id]/me/route.ts`](app/api/tours/[id]/me/route.ts) | The visitor's tour and whether they were invited, for a page that missed the message |
| [`app/tour/page.tsx`](app/tour/page.tsx) | Client Component: the tour, for the guide (back camera, the questions, **Invite to speak**) and for visitors (the guide's video, questions, **Speak**) |
| [`app/page.tsx`](app/page.tsx), [`app/guide/page.tsx`](app/guide/page.tsx) | The ticket form, and the staff page with the tours, their tickets and the attendance |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/museum-live-tour
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `GUIDE_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/guide, sign in with the passcode and press **Create the tour and its tickets**. Press **Open the tour as the guide**, then **Start the tour**.
5. In two private windows (or other browsers), open http://localhost:3000, enter one of the ticket codes each and press **Go to the tour**, then **Watch the tour**.
6. In a visitor's window, send a question. On the guide's page press **Invite to speak** next to it: the visitor's page joins again and shows **Speak**.

Use headphones or mute the speakers, or the windows will feed back. Phone browsers allow the camera only on `https://` pages: to guide from a phone, deploy the app or use a tunnel. On your computer the tours are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `museum-live-tour/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the tours can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **Tours and tickets.** A tour has a title, a start time, a room (`tour-<id>`) and nine ticket codes: with the guide that makes ten, the Free plan's room size. Each ticket is a seat, and the seat is the identity in the room (`visitor-3`), so the same ticket opened in a second browser replaces the first instead of taking another place.
2. **Signing in with a ticket.** `POST /api/tickets` finds the tour of the code and puts the tour and the seat in a signed, HTTP-only cookie. The token route reads them from there, never from the request.
3. **Three kinds of token.** `POST /api/tours/<id>/token` gives the guide `camera` and `microphone` with messages, a ticket holder of this tour `publish: false` with the `message` grant (to send questions), and an invited visitor the `microphone` source and nothing else. A ticket of another tour gets 401.
4. **The guide's phone.** The guide's page publishes the back camera (`facingMode: 'environment'`) and the microphone. The SDK publishes the camera as simulcast, so a visitor on a slow connection, or with a small window, receives a smaller layer instead of stalling.
5. **Questions.** Visitors send on the topic `question` with `to: ['guide']`, so other visitors never see them. The guide's page lists them oldest first, with the sender's name from the room. purpleUMe does not moderate chat text: the guide's list is the filter.
6. **Invite to speak.** `POST /api/guide/invite` notes the seat as a speaker and sends a message from the server, topic `invite`, to that visitor only. It arrives without `from`, so no visitor can fake it. Grants are fixed when a token is minted, so the visitor's page joins again (a new `key` on `RoomProvider`), and the new token allows the microphone. **Speak** publishes it; the guide's page shows who is speaking. A page that missed the message learns it from `GET /api/tours/<id>/me` every ten seconds.
7. **Weak Wi-Fi.** When the guide walks between access points the SDK reconnects by itself; both pages show that the stream is catching up. Phone browsers may block sound until a tap; visitors then see **Play sound** (`usePlaybackBlocked`).

## Webhooks

The attendance count is optional; the tour works without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `participant.joined`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route checks the signature on the raw body (`request.text()`), ignores repeated deliveries by their event id, and counts each seat of a tour once.

## Before you go live

- **Room size.** Every visitor is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. Set `TICKETS_PER_TOUR` in [`lib/tours.ts`](lib/tours.ts) to your plan's size minus the guide, and sell tickets per tour up to it.
- **Your booking.** Issue ticket codes from your ticket shop instead of the staff page, and send them by email.
- **Your sign-in.** Replace the guide passcode with your staff accounts.
- **Speakers.** An invited visitor keeps the microphone for the rest of the tour. To take it back, the server can mute that visitor's microphone with `participants.mute`, which holds until the room closes.
- **Walk the route first.** Run the [network test](https://purpleume.com/network-test/) along the route, including the basement and the courtyard, and decide where the guide pauses when the signal is weak.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set GUIDE_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the tours need Redis: add Upstash under Storage in the project, and deploy again |
| `this ticket code is not valid` | Check the code; it is not case-sensitive |
| `show your ticket for this tour first` | The browser is signed in with a ticket of another tour; enter the ticket again |
| `The guide is not here yet.` | Questions go to the guide only; wait until the guide starts the tour |
| `limit_exceeded` when joining | The room reached your plan's size |
| `device_permission_denied` | Allow the camera and microphone for the site; phones need `https://` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes (the guide's, a ticket holder's and an invited visitor's grants, a ticket of another tour or a wrong code refused, the invitation message to that visitor only with a stand-in for the REST client, an invitation that holds when the visitor is not in the room, staff-only routes and a forged cookie) and of the webhook (each visitor counted once, the guide not counted, a wrong signature or a changed body refused, repeated deliveries ignored). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [simulcast](https://purpleume.com/docs/simulcast/), [webhooks](https://purpleume.com/docs/webhooks/), [concepts](https://purpleume.com/docs/concepts/).
