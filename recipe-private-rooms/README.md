# Next.js recipe: members-only rooms

Whoever holds a valid token for a purpleUMe room can join it, so a private room is a room whose tokens only members get. In this Next.js App Router app, each group has a room named from the group id, the token route checks the session and the membership before it mints, and the group's owner can remove a member, which also puts them out of a call in progress with a ban. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-private-rooms&project-name=recipe-private-rooms&repository-name=recipe-private-rooms&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret, and adds an Upstash Redis database for the groups (on Vercel each request may run in a new instance, so memory does not hold them).

| File | What it does |
| --- | --- |
| [`app/api/rooms/[id]/token/route.ts`](app/api/rooms/[id]/token/route.ts) | `POST`: the session, the membership, then a token for `group-<id>` with the identity `user-<user id>` and a ttl of five minutes; 401, 403 or 404 otherwise |
| [`app/api/rooms/[id]/members/route.ts`](app/api/rooms/[id]/members/route.ts) | `POST`: the owner adds or removes a member; removing calls `participants.remove(room, identity, { ban: true })` |
| [`app/rooms/[id]/page.tsx`](app/rooms/[id]/page.tsx) | Server component: the same membership check, `notFound()` for outsiders, and for the owner the members and the attendance |
| [`app/rooms/[id]/call.tsx`](app/rooms/[id]/call.tsx) | Client component: `RoomProvider` whose `getToken` asks the token route, so every reconnect repeats the check |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | `participant.joined` and `participant.left`, verified on the raw body, into each group's attendance |
| [`lib/groups.ts`](lib/groups.ts) | The groups and members (your data), and the room and identity made from your ids |
| [`lib/session.ts`](lib/session.ts), [`app/api/session/route.ts`](app/api/session/route.ts) | The demo sign-in: **Sign in as** one of four users, in a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-private-rooms
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, sign in as **Ana**, open **Design team** and join the call. In a private window, sign in as **Bo** and do the same. Sign in as **Chen** in a third browser: **Design team** answers 404, and the token route 403.
5. As Ana, click **Remove** next to Bo. Bo's call ends with "You were removed", and Bo gets no new token. Click **Add** to make Bo a member again; joining stays refused until the tokens issued to `user-bo` have expired (five minutes).

Without Upstash, the groups live in the memory of the server and go back to the demo data on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-private-rooms/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Room names are yours.** The room of a group is `group-<group id>` and the identity of a user is `user-<user id>`. The browser sends neither: the token route makes both from your data, so a page cannot ask for another group's room or another person's identity.
2. **The check that makes it private.** `POST /api/rooms/<id>/token` reads the session from the cookie, loads the group, and answers 401 without a session, 403 when the user is not a member, and a token otherwise. The token is signed locally with `AccessToken.mint` (no request to purpleUMe) and is valid for five minutes.
3. **Every reconnect is checked again.** The call page joins with `RoomProvider getToken={...}` pointing at the same route. The SDK calls it to join and again whenever a reconnect needs a fresh token, so someone who lost membership gets no new token at the next reconnect.
4. **The page check.** `app/rooms/[id]/page.tsx` runs the same check in a server component and calls `notFound()` for outsiders. It only spares them an empty page; the token route is what keeps them out.
5. **Removing a member.** The owner's **Remove** posts to the members route, which deletes the membership first and then calls `participants.remove('group-<id>', 'user-<user id>', { ban: true })`. The member's page gets `disconnected` with `kicked`. With the ban, tokens they still hold do not let them back in, until those tokens expire. A `not_found` answer means they were not in the call, and the removal stands.
6. **Attendance.** With a webhook endpoint set up, `participant.joined` and `participant.left` for `group-` rooms are verified on the raw body (`request.text()`), de-duplicated on the event id, and listed on the owner's page.

## Webhooks

The attendance list is optional; the rooms work without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.joined` and `participant.left`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **Your sign-in.** Replace `lib/session.ts`, `lib/current-user.ts` and `/api/session` with your auth library's session, and keep the token route reading the user from it. Anything else that mints tokens, such as a second API or a script, must run the same membership check.
- **Your members.** Replace `lib/groups.ts` with your database. Changing a membership here reads and writes the whole group, which is fine for a demo; with several admins at once, use a table of memberships.
- **Bans and token lifetime.** A ban lasts until the tokens issued for that identity expire, which is why the ttl here is five minutes and renewals go through `getToken`. If you add someone back, they can join once those tokens have expired.
- **Removal that fails.** If the REST call fails for another reason than `not_found`, it is logged, and the member stays in the call until they leave or reconnect; the next token request is refused either way. Retry the call if that matters.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `not a member of this group` | Sign in as a member, or have the owner add you |
| `the identity is banned from this room` | You were removed with a ban; wait until your earlier tokens have expired (five minutes) |
| The attendance stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token route (member, non-member, no session, forged and expired cookies, the claims), of the members route with a stand-in for the REST client (removal with ban, no token afterwards, `not_found`, owner only), and of the webhook (signature, a changed body, duplicates, other rooms). No request goes to purpleUMe.

More: [concepts](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [webhooks](https://purpleume.com/docs/webhooks/).
