# User reports and bans

Automatic moderation looks at video, but people also misbehave in what they say and how they act. This sample adds the human side to a group video room: a **Report** button on each person's tile, a review page where staff see the reports grouped by person, and decisions that act through the REST API: **Ban** removes the person from the rooms they were reported in with `ban` and puts them on your blocklist, so no room gives them a token; **Warn** sends a message to that person only; **Dismiss** closes the case. When three different people in one room report the same person, they are removed at once and the case waits for review. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Reports, reviews and bans cost nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=report-and-ban&project-name=report-and-ban&repository-name=report-and-ban&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20review%20page&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for reports, cases and the blocklist, and asks for two values: your API key secret, and the passcode staff sign in to the review page with.

| File | What it does |
| --- | --- |
| [`lib/reports.ts`](lib/reports.ts) | Reports and cases, the automatic removal after three reporters, and the decisions: Ban (`participants.remove(..., { ban: true })` and the blocklist), Warn (`rooms.sendMessage` to that identity), Dismiss |
| [`app/api/report/route.ts`](app/api/report/route.ts) | Checks with `participants.list` that the reporter and the reported person are both in the room, then files the report |
| [`app/api/token/route.ts`](app/api/token/route.ts) | Refuses users on the blocklist, then mints a token with a short ttl |
| [`app/call.tsx`](app/call.tsx) | Client component: the room, a **Report** menu on each remote tile, `participantLeft` with the reason, and a warning from staff |
| [`app/review/page.tsx`](app/review/page.tsx), [`app/api/cases/`](app/api/cases/) | The review page for staff: cases grouped by person, with earlier decisions, and Ban, Warn and Dismiss |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts) | `participant.left` with `kicked` or `banned`, verified on the raw body, recorded next to the decision |
| [`lib/session.ts`](lib/session.ts), [`lib/users.ts`](lib/users.ts) | The demo sign-in (a name in a signed cookie) and the staff passcode |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/report-and-ban
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose an `ADMIN_PASSCODE` of at least 12 characters, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in four browser profiles (or private windows of different browsers), and join the room `lobby` with four names.
5. From three of them, press **Report** on the fourth person's tile and send a report. After the third, that person is removed from the room, and the others see that they were removed. They can join again, since the automatic step removes without a ban.
6. Open http://localhost:3000/review, sign in with the passcode, and press **Ban for 7 days** on their case. They are removed again, and joining any room now answers "You are banned until ...". **Warn** on another case shows a warning to that person only.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, everything lives in the memory of the server, bans included, and is gone when it restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `report-and-ban/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **The report is checked.** The page sends the room, the reported identity, a reason and a comment. `/api/report` takes the reporter from the session, and asks purpleUMe with `participants.list(room)` whether both are in that room right now. Nobody can report a person they never met, and the reported name comes from purpleUMe, not from the page.
2. **Cases.** Reports are kept on a case per reported identity, with the rooms they were made in. One person's repeated reports count once toward removal, and one person can send ten reports an hour.
3. **Automatic removal.** When three different people in a room have reported the same person, the server calls `participants.remove(room, identity)` without `ban`. The person can come back; the case stays open for staff.
4. **Ban.** The decision first puts the identity on the blocklist with an end date, then calls `participants.remove(room, identity, { ban: true })` for each room of the case. Their page gets `disconnected` with `kicked`; the others get `participantLeft` with the reason `banned`. `ban` keeps the tokens they still hold from working in that room; the blocklist keeps `/api/token` from minting them a new one for any room, until the ban ends.
5. **Warn.** `rooms.sendMessage(room, { topic: 'warning', payload, to: [identity] })` reaches that person only. Their page shows `warning` messages only without `from`, which is how a message from your server arrives.
6. **The webhook.** With a webhook endpoint set up, `participant.left` events with the reason `kicked` or `banned` are verified on the raw body, de-duplicated on the event id, and recorded on the case, so the review page shows when a removal took effect.

## Webhooks

The record of removals is optional; reports and bans work without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **Accounts.** The identity here comes from a cookie, so clearing cookies gives a new one. Key reports and the blocklist on your user accounts, and run the blocklist check in everything that mints tokens.
- **Your rule for automatic removal.** Three reporters is a starting point. In a room of strangers, people can gang up on someone; in a small room, three may be everyone. Set the number in `lib/rules.ts`, and review every automatic removal.
- **Reports in a database.** Keep reports, decisions and appeals in your database, with the staff member who decided. Show the reported person how to appeal.
- **Staff accounts.** One shared passcode is a demo. Give each moderator an account and a role in your sign-in.
- **Token lifetime.** A REST ban holds while the tokens issued for that identity are valid, which is why the ttl here is ten minutes; the blocklist covers the time after.
- **The secret.** Keep it in server code only. Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `wrong passcode` on the review page | Check `ADMIN_PASSCODE`; it must be at least 12 characters |
| `both of you must be in the room` | The reported person left, or the page is from another room; reports are for people in the call now |
| `You are banned until ...` | That identity is on the blocklist; restart the server to clear it on your computer, or wait for the date |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| No removals on the review page | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of reporting with a stand-in for the REST client (both in the room, a closed room, yourself, a bad reason, repeated reports, the automatic removal after three reporters, counted per room), of the decisions (Ban with `ban: true` in every room and the blocklist in the token route, a ban for someone who already left, Warn to that person only, Dismiss, staff only), of the token and of the webhook (signature, duplicates, the removal recorded). No request goes to purpleUMe.

More: [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/), [browser SDK](https://purpleume.com/docs/web-sdk/), [webhooks](https://purpleume.com/docs/webhooks/).
