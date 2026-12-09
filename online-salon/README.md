# A members-only online salon in Next.js

A host runs live sessions for paying members. The host adds members and sends each one a personal link; the member's page shows the session calendar, and **Join** opens ten minutes before a session starts. In the session, members watch the host's camera and shared screen, chat, and raise a hand; the host can bring a member on camera, take them off again, or remove a member and ban them from the session. Ending a membership takes the member out of any open session, and the next token request is refused. The server checks the membership, the session's time and its ban list each time it mints a token. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 55 hours a month of a session with the host and 24 members during the beta** (25 people, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 hours after it. Members who only watch count as participants too. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=online-salon&project-name=online-salon&repository-name=online-salon&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the members and sessions, and asks for two values: your API key secret and the host's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/sessions/[id]/token/route.ts`](app/api/sessions/[id]/token/route.ts) | `POST`: a member's token, after the membership, ban and time checks; viewer or speaker grants |
| [`app/api/host/sessions/[id]/stage/route.ts`](app/api/host/sessions/[id]/stage/route.ts) | **Bring on** and **Take off**: the speaker list, and a server message on the topic `stage` to the member |
| [`app/api/host/sessions/[id]/remove/route.ts`](app/api/host/sessions/[id]/remove/route.ts), [`lib/remove.ts`](lib/remove.ts) | **Remove and ban** with `participants.remove(..., { ban: true })`, and removing a member whose membership ended |
| [`app/api/host/members/route.ts`](app/api/host/members/route.ts), [`app/api/host/members/[id]/end/route.ts`](app/api/host/members/[id]/end/route.ts) | Members and their links; ending a membership |
| [`app/m/[code]/route.ts`](app/m/[code]/route.ts) | A member's link: a signed cookie, then the calendar |
| [`lib/salon.ts`](lib/salon.ts) | Members, sessions, and when a session's doors are open |
| [`app/page.tsx`](app/page.tsx), [`app/s/[id]/member-session.tsx`](app/s/[id]/member-session.tsx) | Client Components: the calendar, and the member's session with the raised hand and the reconnect on a `stage` message |
| [`app/host/page.tsx`](app/host/page.tsx), [`app/host/s/[id]/host-session.tsx`](app/host/s/[id]/host-session.tsx) | Client Components: the host's calendar and members, and the host's session |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-salon
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/host and sign in with the passcode. Add a session that starts in a few minutes, and add a member.
5. Copy the member's link into a private window (or another browser). The calendar shows the session; **Join** appears ten minutes before the start.
6. In the host's window, press **Open** on the session. The host's camera starts; **Share notes** shares a screen. Join from the member's window, raise a hand, and press **Bring on** in the host's window: the member's page reconnects with the camera and microphone.

Use headphones or mute the speakers, or the windows will feed back. On your computer the members and sessions are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `online-salon/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the members and sessions can stay in memory, but they are lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep them.

## How it works

1. **Members.** The host adds a member; the server gives them the identity `member-<uuid>` and a random link code. `GET /m/<code>` puts the member in a signed cookie and sends them to the calendar. This stands in for your sign-in and your payments: replace it with your accounts, and set `active` from your billing.
2. **The doors.** A session has a start and a length; its room is `salon-<id>`. The doors open ten minutes before the start and close at the end. The calendar asks again every 30 seconds, so **Join** appears by itself.
3. **Tokens.** `POST /api/sessions/<id>/token` checks the member's cookie, that the membership is active, that the member is not banned from the session, and that the doors are open, then mints a token for five minutes. Members may subscribe and send messages; members the host brought on may also publish the camera and microphone. The token is short, so a reconnect after a membership ends or a ban asks again and gets a 403.
4. **The session.** The member's page joins with `RoomProvider` and shows the host's shared screen and camera large and the members on camera beside them. The chat is `useMessages('chat')` and the raised hand `useMessages('hand')`; the host's page lists the hands. The host's token may publish the camera, the microphone and a screen.
5. **Bring on and take off.** A token's grants are fixed, so **Bring on** adds the member to the session's speakers and the server sends a message on the topic `stage` to that member with `rooms.sendMessage`. The member's page sees a message with no sender (from the server), gives `RoomProvider` a new key and joins again with a token that has the camera and microphone. **Take off** does the same the other way.
6. **Removing.** **Remove and ban** puts the member on the session's ban list and calls `participants.remove(room, identity, { ban: true })`. **End membership** marks the member inactive and removes them from every session whose doors are open. `not_found` from these calls means the member was not in the room, and is fine.

## Before you go live

- **Your sign-in and billing.** Replace the member links and the host passcode with your accounts, and set `active` from your payment provider's webhooks. Check the webhook's signature on the raw body.
- **Room size.** Members count toward the room size of your plan (Free 10, Pro 25, Business 100 participants). For a larger audience, keep the room for the host and the members on camera, and send the session out another way.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the members and sessions need Redis: add Upstash under Storage in the project, and deploy again |
| `open your member link first` | Open the member's link in this browser; the cookie is set by the link |
| `the doors open ten minutes before the start` | Wait for the time on the calendar; the **Join** link appears by itself |
| `you were removed from this session` | The host removed this member; the ban lasts for the session |
| `This link is not valid.` | The link is incomplete, or the members were lost when the server restarted (memory) |
| `room_full` | The room holds as many people as your plan allows |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
npm test
```

runs the tests of the routes with a made-up secret and a stand-in for the REST client: the doors, viewer and speaker grants, a ban and an ended membership refusing the token, **Bring on** sending the `stage` message to the member, the host's cookie, and made-up member links. No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/).
