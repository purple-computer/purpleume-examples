# Online meet-and-greet: timed 1:1 turns

A talent sits in one room for the whole event. Fans with a ticket wait in a queue, and when a fan's turn comes, the server gives them a token for the talent's room. The countdown starts when the fan is really in the room, both pages show it, and when time is up the server removes the fan and calls the next one. The talent never has to touch a button. purpleUMe checks each fan's video, and blurs or hides what it flags. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 134 hours of turns a month during the beta** (the talent and one fan, the fan's video moderated), and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated camera: that many hours of turns. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fan-meeting&project-name=fan-meeting&repository-name=fan-meeting&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20talent%20and%20the%20staff&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret and the passcode of the talent and the staff, and adds an Upstash Redis database for the tickets and the queue (on Vercel each request may run in a new instance, so memory does not hold them).

| File | What it does |
| --- | --- |
| [`lib/meeting.ts`](lib/meeting.ts) | The event: tickets, the queue, the fan's token, and `tick`, which starts each countdown, ends each turn and calls the next fan |
| [`app/api/redeem/route.ts`](app/api/redeem/route.ts) | `POST`: a ticket code and a name join the queue |
| [`app/api/turn/route.ts`](app/api/turn/route.ts) | `GET`: the fan's place or turn, and the end time; moves the event on |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: the fan's token, only during their turn |
| [`app/api/host/`](app/api/host/) | The talent's and the staff's routes: sign in, the talent's token, state, tickets, pause, resume, **End this turn now** |
| [`app/fan.tsx`](app/fan.tsx) | The fan's page: ticket, queue, the call with the countdown, thank you |
| [`app/talent/console.tsx`](app/talent/console.tsx) | The talent's page: the room, the fan with the countdown, and the staff controls |
| [`app/shared.tsx`](app/shared.tsx) | The countdown from the server's `turn` message, the tiles, starting the camera |
| [`lib/host.ts`](lib/host.ts) | The talent's and the staff's sign-in with `HOST_PASSCODE` and a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fan-meeting
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/talent, sign in with the passcode and press **Start the event**. Issue two tickets of 20 seconds each.
5. Open the first ticket link in a private window and the second in another browser, and type a name in each. The first fan is called at once, joins, and both pages count down; when it reaches zero, the first fan sees a thank-you page and the second is called. Use headphones or mute the speakers, or the windows will feed back.

Without Upstash, the tickets and the queue live in the memory of the server and are lost on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `fan-meeting/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Tickets.** The staff issue tickets with a turn length; each has a public id and a secret code (`crypto.randomUUID`). The link is `/?code=<code>`. The code is not a token: the server looks it up. `POST /api/redeem` puts the ticket in the queue and keeps the code in a cookie.
2. **One room for the event.** The talent joins the event's room (`MEET_ROOM`, `fan-meeting` by default) once and stays. Their camera and microphone are published once for the whole event.
3. **The clock is the server's, moved by the polls.** The fan's page asks `GET /api/turn` and the talent's page asks `GET /api/host/state` every two seconds, and each request runs `tick`. Nothing has to wake the server up, so it runs on Vercel functions as well as on one Node process.
4. **Your turn.** `tick` calls the first fan in the queue. Only then does `POST /api/token` answer for that ticket: a token with the identity `fan-<ticket id>`, the ticket's name, a ttl of 60 seconds to join, the camera and the microphone, and `moderation: true`.
5. **The countdown starts in the room.** While a fan is called, `tick` asks `participants.list` (at most every two seconds) whether that identity is in the room. When it is, the turn gets its end time, and the server sends it on the topic `turn` with `rooms.sendMessage`, so both pages start the same countdown at once. A fan who does not join within 45 seconds keeps the ticket and the next fan is called.
6. **Time up.** When the end time passes, `tick` marks the ticket used and calls `participants.remove` with `ban: true`: the fan leaves the room, and their token cannot bring them back. The fan's page sees the disconnect and shows the thank-you page. The staff can also **End this turn now** or pause the queue.

## Before you go live

- **Your checkout.** Replace **Issue tickets** with your own checkout, and store each ticket with the buyer's account, so a removed fan's identity comes from the ticket and not from anything they type.
- **One tick at a time.** On several instances, two polls can run `tick` together. Take a short lock in Redis around it (`SET ... NX PX`), or run the queue in one worker process.
- **Lost connections.** The SDK reconnects by itself; this sample keeps the original end time. Decide whether your rule gives back the lost seconds.
- **Moderation.** Fan videos are moderated whatever the project's default is. Set the action of each category (`blur` or `block`) in the project's [moderation settings](https://purpleume.com/docs/moderation/); `block` stops a flagged video before it reaches the talent.
- **Rate limits.** Add your platform's rate limiting in front of `/api/redeem`, so nobody can try codes quickly, and set a spending limit in the dashboard.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Set `HOST_PASSCODE` in `.env` or the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `This ticket is not valid.` after a restart | Without Upstash the tickets were in memory; issue new ones |
| Nobody is called | The queue is paused, or no page is open: the polls move the event on |
| The countdown does not start | The fan has not joined the room yet (camera refused, or still connecting); after 45 seconds the next fan is called |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes and of `tick` with a stand-in for the REST client: redeeming a ticket, no token before the turn and the fan's token at it, the countdown starting only when the fan is in the room with one `turn` message, removal with a ban when time is up and the next fan called, the no-show who keeps the ticket, pause and **End this turn now**, the staff routes, and `GET /healthz`. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/).
