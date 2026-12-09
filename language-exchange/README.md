# Language exchange

A Japanese speaker learning English is paired with an English speaker learning Japanese for a fifteen-minute video call. Both screens count down the same time; at half time the server tells both to switch languages, and at the end it closes the room and offers the next partner. A notes panel carries words and corrections between the two. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 2,700 fifteen-minute sessions a month during the beta** (two people, 720p, video not moderated), and the free allowance alone about 1,350 after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=language-exchange&project-name=language-exchange&repository-name=language-exchange&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the queue and the sessions, and asks for one value: your API key secret.

| File | What it does |
| --- | --- |
| [`lib/matcher.ts`](lib/matcher.ts) | The queue: a reciprocal partner first (you teach what they learn and the other way round), a one-way partner after 20 seconds of waiting |
| [`app/api/match/route.ts`](app/api/match/route.ts) | Pairs the learner, and answers with a token, the partner, the session's start, half time and end on the server's clock |
| [`app/api/cue/route.ts`](app/api/cue/route.ts) | At half time and at the end: checks the server's clock, sends the cue to the room once with `rooms.sendMessage`, and closes the room with `rooms.close` |
| [`app/exchange.tsx`](app/exchange.tsx) | Client component: the call, the clock, the switch banner, the notes (`room.sendMessage` on `notes`), Next partner and Report |
| [`app/api/report/route.ts`](app/api/report/route.ts) | Keeps the partner out of the matcher for a day and removes them with `participants.remove(..., { ban: true })` |
| [`app/api/profile/route.ts`](app/api/profile/route.ts), [`lib/session.ts`](lib/session.ts) | Name, the language you speak and the one you learn, in a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/language-exchange
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`. To watch a whole session quickly, set `SESSION_SECONDS=60`. Then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000. Enter a name, **I speak** Japanese, **I am learning** English, and press **Find a partner**. In a private window, do the same with English and Japanese the other way round. The two are paired, and both see the same clock and the language to speak.
5. Type a word in **Notes** on one side: it appears on the other. At half time both screens say **switch to Japanese**; at the end the call closes on both and **Next partner** looks for someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person. Without Upstash, the queue lives in the memory of the server.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `language-exchange/render.yaml`. Render asks for the value, builds the app and checks `GET /healthz`.

## How it works

1. **Pairs by language.** The profile names the language you speak and the one you learn. The matcher looks for someone who speaks what you learn and learns what you speak. After 20 seconds of waiting on both sides, it accepts a one-way partner, and the whole session is in the one language that works for both. A short lock around each match keeps two people who ask at the same moment from taking the same partner. Two people who just talked are not paired again for five minutes.
2. **One clock.** The match answer carries the session's start, half time and end in the server's milliseconds, and the server's time when it answered. Each page counts from those, so both screens show the same remaining time even when the computers' clocks differ.
3. **Cues from the server.** When a page's clock reaches half time, it posts to `/api/cue`. The server checks its own clock, sends `{ kind: 'switch', language }` on the topic `cue` with `rooms.sendMessage` once per session (whichever page asks first), and both pages show the banner. Pages accept cues only without `from`, which is how a message from your server arrives.
4. **Time up.** At the end, `/api/cue` sends `{ kind: 'end' }` and closes the room with `rooms.close`. Both pages get `disconnected` with `room_closed`, and `/api/token` refuses a new token for a session that is over.
5. **The token.** It is minted for the session's room with a ttl a little longer than the session, the learner's name, and the languages in `metadata`. `getToken` asks `/api/token` when the SDK reconnects.
6. **Notes.** `room.sendMessage(text, { topic: 'notes' })` goes to the partner; your own notes are added on your screen.
7. **Report.** The server knows the partner from the session, so the browser sends nothing. It bans the partner from the matcher for a day, then removes them with `participants.remove(room, identity, { ban: true })`.

## Before you go live

- **Accounts.** The profile lives in a cookie here. Use your sign-in, and key bans and recent partners on the account, so that clearing cookies does not undo a ban.
- **Level and interests.** Add the learner's level and topics to the profile and to the matcher's choice, for example a partner within one level.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **A page that is closed.** The cues are asked for by the pages. If both partners close the page, nobody asks, and the room ends by itself when the last one leaves.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Keep it in server code only. Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| Always "Looking for a partner" | Nobody with the opposite pair is searching. Open a second window that does not share the cookie, with the languages the other way round, or wait 20 seconds for a one-way partner |
| `You cannot be matched right now` | You were reported. The ban lasts a day; restart the server to clear it on your computer |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the matcher (reciprocal pairs, one-way after the wait, people who stopped asking, recent partners, bans) and of the routes with a stand-in for the REST client (the profile, the token and the server clock, cues refused before their time and sent once, the room closed at the end, Report with its ban). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
