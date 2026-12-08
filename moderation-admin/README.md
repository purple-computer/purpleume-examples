# Moderation console

A console for the people who look after your rooms. It lists the moderation incidents of a project, newest first, with filters and the details of each one; shows the rooms that are open now and who is in them, with the moderation state of each camera; removes or bans a participant and closes a room; and shows and changes the project's moderation settings. With the webhook set up, new flags and pauses of moderation appear while the page is open.

Everything goes through the REST API with `@purpleume/server`, from the application's server: the API key secret never reaches the browser.

**Status:** This example has not yet been tested on Vercel, Render or Upstash. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Vercel・Render・Upstash での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

The console reads and changes the rooms of your other applications: their minutes are counted in those calls. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=moderation-admin&project-name=moderation-admin&repository-name=moderation-admin&env=PURPLEUME_API_SECRET,ADMIN_PASSCODE&envDescription=The%20API%20key%20secret%20(pum_sk_...)%20of%20the%20project%20you%20moderate%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20console&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fmoderation-admin%23run-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the webhook's feed and the sign-in limit, and asks for two values. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/page.tsx`](app/page.tsx) | Sign-in, and the three tabs |
| [`app/incidents.tsx`](app/incidents.tsx) | The incident list, its filters, the details of one incident, and the webhook's news |
| [`app/rooms.tsx`](app/rooms.tsx) | The open rooms, their participants, Remove, Remove and ban, Close the room |
| [`app/settings.tsx`](app/settings.tsx) | The moderation settings form; Save sends only what changed |
| [`app/api/`](app/api/) | Route Handlers: each checks the admin's cookie, then calls the REST API |
| [`lib/rules.ts`](lib/rules.ts) | The session cookie and the checks of what the browser sends (filters, names, settings) |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | Receives `moderation.flagged`, `moderation.paused` and `moderation.resumed` (optional) |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | The webhook's feed and the sign-in limit: in memory on your computer, in Redis when it is deployed |

## Run it

You need Node.js 20.9 or later, a purpleUMe account, and a project with rooms to look at. Any of the other examples, for example [random-chat](../random-chat/), can make some.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project you want to moderate. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/moderation-admin
   npm install
   cp .env.example .env.local
   ```

3. In `.env.local`, set `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `ADMIN_PASSCODE`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 and sign in with the passcode. Incidents shows the project's incidents. Start a call in another example of the same project, open Rooms, and press the room: its participants appear, and Remove or Remove and ban takes one of them out of the call.

## How it works

1. **Sign-in.** One passcode, `ADMIN_PASSCODE` (a mock sign-in: a cookie with an expiry time, signed with the passcode, `SameSite=Strict` so that another site cannot make your browser press the buttons). Every Route Handler checks it before it calls purpleUMe. Ten tries per IP address in 10 minutes.
2. **Incidents.** `moderation.listIncidents` (`GET /v1/moderation/incidents`), 50 at a time, newest first, with "Load more" for the next page. The REST API filters by room and by time (`since`); category and action are filtered on the page, among the incidents loaded. An incident has the time, the category and score, the action that was applied, the room, the participant's identity, the track's source and where the frame was analysed. purpleUMe stores no frames, so the console shows what was seen as the category and the score. From an incident, Remove and Remove and ban act on that identity in that room, and "Open the room" shows who is in it now.
3. **Rooms.** `rooms.list` and, for the room you press, `participants.listAll`, every 5 seconds: identity, name, join time, how the connection reaches the server, and the moderation state of each video track (`clear`, `flagged`, `unavailable`, `off`).
4. **Remove and ban.** Remove is `participants.remove(room, identity)`: the participant is disconnected, and can join again at once with a token they still hold. Remove and ban is `participants.remove(room, identity, { ban: true })`: the identity also cannot join this room again until the tokens it holds expire. Close the room is `rooms.close`: everyone is disconnected. A ban ends by itself when those tokens expire. To keep someone out of your service for longer, your token server refuses them (see "Before you go live").
5. **Settings.** `moderation.getSettings` and `moderation.updateSettings` (`GET` and `PATCH /v1/moderation/settings`). The form sends only the fields that changed, and in `actions` and `thresholds` only the categories that changed. The server checks every field before it sends anything. They apply to rooms in progress within seconds; `mode` to rooms opened afterwards. `allowDistillation` is shown but not changed: it is not offered on customer traffic yet.
6. **Audit log.** Every remove, ban, close and change of settings is written to the log as one JSON line.

## Webhooks (optional)

Without them the console works the same; new incidents appear when you press Search.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `moderation.flagged`, `moderation.paused` and `moderation.resumed`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The handler verifies each delivery on the raw body and keeps the newest 100 events, each event id once. The Incidents tab asks for them every 5 seconds: it offers to show new flags, and says when the account's moderation is paused and until when.

## Before you go live

This example shows the mechanics. A console that can remove people and change moderation for everyone needs more:

- **Sign-in and roles.** Replace the passcode with your staff's own accounts and a moderator role, with two-factor sign-in. Check the role in every Route Handler, as this one checks the cookie.
- **A record of decisions.** Keep who removed or banned whom, when and why, in your database, so that you can answer appeals and see repeat cases. The incident list does not know what your staff decided. Here, decisions go to the log only.
- **Banning from your service.** A ban here keeps an identity out of one room until its tokens expire. To keep a person out of everything, put them on your own blocklist and have your token server refuse to mint tokens for them. Keep token lifetimes short, so that a ban takes hold soon.
- **Reports from users.** purpleUMe moderates video only. Reports about chat, audio or behaviour come from your users: receive them in your application and act on them with the same remove and ban.
- **What moderation does not do.** It does not detect child sexual abuse material, and its models make mistakes in both directions. A flag is a score above a threshold, not a finding. Read [moderation](https://purpleume.com/docs/moderation/) before you choose actions and thresholds.
- **One project per key.** An API key belongs to one project. To moderate several projects, run one console per project, or extend it to hold a key for each.
- **Personal data.** Identities, names and incident times are personal data in many places. Limit who can open the console, and decide how long you keep what it shows.
- **The secret.** Do not give it a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE` | Add it to `.env.local` and restart, or to the project's environment variables and deploy again |
| `Add an Upstash Redis database` | On Vercel the console needs Redis: add Upstash under Storage in the project, and deploy again |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| No incidents | Nothing was flagged in this project yet, or in the last 90 days, or moderation is off: see Settings |
| No room is open right now | Rooms exist only while someone is in them. Start a call in the same project |
| `Not in the room any more.` | The participant left before you pressed the button |
| Saving `mode` `fixed` is refused | Fixed mode needs a paid plan (Pro or above) |
| The webhook answers 400 | The signing secret does not match the endpoint, or something between purpleUMe and the application changed the body |

## Test

```sh
npm test
```

runs the tests of the session cookie, the checks of filters, names and settings changes, and the webhook handler with deliveries signed by `signWebhook` from `@purpleume/server`: repeated deliveries, deliveries out of order, bad signatures and event types it does not use.

More: [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
