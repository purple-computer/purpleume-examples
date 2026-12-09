# Anonymous random voice chat

Visitors press **Talk**, are paired with a stranger and hear each other's voice: no faces, no names, only a random nickname and colour for each call. **Next** moves on to someone new and **Report** removes the stranger and keeps their device out of matching for a day. The server mints tokens with `maxResolution: 'audio'`, so the room carries voice only. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 3,300 hours of these calls a month during the beta** (two people, audio rooms are priced as audio), and the free allowance alone about 1,600 hours after it. Audio is not moderated, so nothing is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-voice-chat&project-name=random-voice-chat&repository-name=random-voice-chat&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the queue and the bans, and asks for one value: your API key secret.

| File | What it does |
| --- | --- |
| [`lib/server.ts`](lib/server.ts) | `mint()`: a token with `maxResolution: 'audio'`, `sources: ['microphone']` and the nickname as the name; the anonymous device cookie |
| [`app/voice.tsx`](app/voice.tsx) | Client component: searching, the call, the talking indicator, Mute, Next, Report and the reconnect banners, with `@purpleume/rtc` |
| [`app/api/match/route.ts`](app/api/match/route.ts) | Puts the visitor in the queue, and answers with a token and a nickname once they are paired |
| [`app/api/report/route.ts`](app/api/report/route.ts) | Bans the stranger's device (and address) from matching and removes them with `participants.remove(..., { ban: true })` |
| [`lib/nickname.ts`](lib/nickname.ts) | A nickname and colour made from the identity and the room |
| [`lib/memory-store.ts`](lib/memory-store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | The queue: in memory on your computer, in Redis when it is deployed |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-voice-chat
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and in a private window, accept the rules in both, and press **Talk**. The browser asks for the microphone only. The two are paired, each under a nickname. Open a third window profile to see **Next** pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person. On your computer the queue is kept in memory, so it is empty again when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `random-voice-chat/render.yaml`. Render asks for the value, builds the app and checks `GET /healthz`.

## How it works

1. **An audio room.** `mint()` sets `maxResolution: 'audio'` and `sources: ['microphone']`. The server refuses camera and screen in an audio room, whatever a page tries, and the minutes are priced as audio.
2. **Anonymous by design.** Each browser gets a random device id in an HttpOnly cookie on its first `/api/match`. The identity in the room is an HMAC of it, so the stranger cannot act as you, and the token's name is a nickname made from the identity and the room: the same on both screens, different in every call. The colour travels in the token's `metadata`.
3. **Matching.** The page asks `/api/match` once a second. The first person waits; the next is paired with them in a new room. In Redis this is one Lua script, so two people arriving at the same moment never end up in a room of three. Two people who just talked are not paired again for five minutes.
4. **Talk.** The microphone is published after the visitor presses **Talk**, and that click also lets the browser play the stranger's voice. If it still refuses, a **Play sound** button appears (`playbackBlocked`).
5. **Talking indicator.** The page reads the level of each microphone track (`track.mediaStreamTrack`) with the Web Audio API and lights the dot of whoever speaks. `trackMuted` shows **(muted)** next to the nickname, so silence is not mistaken for a dropped call.
6. **Next and leaving.** **Next** leaves the room, tells `/api/leave` and searches again. When the stranger leaves (`participantLeft` with `left`), the page searches again by itself. When their network drops (`timeout`), the page shows a banner and waits 20 seconds for them to come back; while your own connection drops, the SDK reconnects and the page says so.
7. **Report.** The server already knows who the visitor is talking to, so the browser sends nothing. The server bans that device (and IP address, when known) from matching for a day, then removes them with `participants.remove(room, identity, { ban: true })`.

## Before you go live

This example shows the mechanics. Running a service where strangers talk is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The checkbox on the first page is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **Device bans.** Clearing cookies gives a new device id; the IP address ban catches part of that. If your visitors sign in, ban the account instead.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **IP addresses.** On Vercel the visitor's address comes from the platform. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secret.** Do not give it a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env.local` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage, and deploy again |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| `device_permission_denied` | Allow the microphone for the site in the browser |
| No sound, and a **Play sound** button | The browser blocked playback; press the button |
| `You cannot be matched right now` | You were reported. The ban lasts a day; restart the server to clear it on your computer |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes (the device cookie, the audio-only grants and nickname in the token, no token without a match, Report with its ban by device and by address) and of the in-memory queue (pairing, Next, leaving, bans and the request limits). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
