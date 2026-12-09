# Next.js recipe: invite links

The host of a call pastes a link into an email; guests open it, type a name and join, without an account. The link holds an invite code, not a token. When a guest opens it, a Next.js route handler checks the code (not revoked, not expired, not over its guest limit) and mints a fresh purpleUMe token for that guest and that room only. Revoking a link stops new guests and reconnects, and removes the guests who came in through it. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-invite-links&project-name=recipe-invite-links&repository-name=recipe-invite-links&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret and the host passcode, and adds an Upstash Redis database for the invites (on Vercel each request may run in a new instance, so memory does not hold them).

| File | What it does |
| --- | --- |
| [`app/api/join/route.ts`](app/api/join/route.ts) | `POST`: checks the code, counts the guest, and mints a token with a new guest identity and the link's grants |
| [`lib/invites.ts`](lib/invites.ts) | Invites (your data): the secret code, the room, the kind (speak or watch only), expiry, guest limit, and the guests' seats |
| [`app/join/[code]/page.tsx`](app/join/[code]/page.tsx), [`guest.tsx`](app/join/[code]/guest.tsx) | The guest's page: the title from a server component, then the name, then the call, with `getToken` going back to `/api/join` |
| [`app/api/invites/route.ts`](app/api/invites/route.ts) | `POST`: the host creates a link |
| [`app/api/invites/[id]/revoke/route.ts`](app/api/invites/[id]/revoke/route.ts) | `POST`: marks the link revoked, lists the room's participants and removes the link's guests |
| [`app/api/invites/[id]/host-token/route.ts`](app/api/invites/[id]/host-token/route.ts) | `POST`: the host's own token for the link's room |
| [`app/page.tsx`](app/page.tsx), [`app/host-forms.tsx`](app/host-forms.tsx) | The host's page: sign in, create links, guests used, **Revoke**, **Join as host** |
| [`app/call.tsx`](app/call.tsx) | The call with `@purpleume/react`, for the host and the guests |
| [`lib/host.ts`](lib/host.ts) | The host's sign-in with `HOST_PASSCODE` and a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-invite-links
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, sign in with the passcode, and create a link with **Guests at most** set to 2. Click **Join as host** and join the call.
5. Open the link in a private window (or another browser), type a name and join. A third guest gets "This link has been used by as many guests as it allows". Back on the host's page, click **Revoke**: the guests are removed, and the link now says "This link was revoked". Use headphones or mute the speakers, or the windows will feed back.

Without Upstash, the invites live in the memory of the server and are lost on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-invite-links/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **A code, not a token.** Creating a link stores an invite with a random public id, a secret code (`crypto.randomUUID`), the room `invite-<id>`, the kind, the expiry and the guest limit. The link is `/join/<code>`. Links are forwarded, pasted into chats and kept in browser history; a code that your server checks on every join and every reconnect can be revoked, a token cannot.
2. **The landing page.** `app/join/[code]/page.tsx` is a server component: it looks the code up and shows the meeting's title, or says the link is not valid, revoked or expired. The client component asks for a name; nothing connects before the guest presses **Join**.
3. **One token per guest.** `POST /api/join` checks the code again, counts the guest with an atomic counter (two guests at once cannot both take the last place), and mints a token with `AccessToken.mint`: the link's room, the identity `guest-<invite id>-<random>`, the typed name, a ttl of five minutes, and the link's grants. A **watch only** link mints `publish: false`; a speaker link allows the camera and the microphone. Neither may send messages.
4. **Reconnects go through the same check.** The first answer carries a seat, an HMAC of the identity and the room. `getToken` sends it back when the SDK reconnects: the guest keeps their identity and is not counted again, and a revoked or expired link answers 410.
5. **Revoking.** The host's **Revoke** marks the invite revoked, then lists the room's participants with `participants.list` and removes those whose identity starts with `guest-<invite id>-` with `participants.remove`. Guests from other links and the host stay.
6. **The host.** The host signs in with `HOST_PASSCODE` and joins the link's room with the identity `host` from `/api/invites/<id>/host-token`.

## Before you go live

- **Your sign-in.** Replace the passcode in `lib/host.ts` with your auth library, and keep invites per host in your database.
- **Expiry and limits.** Pick defaults that suit your meetings. The guest counter counts tokens handed to new guests, including a guest who opens the link twice in two browsers. A Free project allows 10 people in a room, so this sample caps a link at 9 guests.
- **Banning a guest.** Guests have no account, so a new join gets a new identity and a ban would not keep them out. Revoke the link and send a new one to the others.
- **Rate limits.** Add your platform's rate limiting in front of `/api/join`, so nobody can try codes quickly, and set a spending limit in the dashboard.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Set `HOST_PASSCODE` in `.env` or the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| **This link is not valid** after a restart | Without Upstash the invites were in memory; create a new link |
| `This link has been used by as many guests as it allows.` | Create a link with a higher limit |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the join route (one identity per guest, the grants of each kind, the guest limit and reconnects, revoked and expired links, unknown codes, forged seats) and of the host routes with a stand-in for the REST client (creating, revoking only that link's guests, the host token, the passcode). No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [reconnection and tokens](https://purpleume.com/docs/reconnection/), [REST API](https://purpleume.com/docs/api/).
