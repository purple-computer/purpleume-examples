# Call-in show

A host runs a live show from the browser and the audience watches. A viewer who wants to talk presses **Call in** with a first name and a topic and waits in line. The host sees the line, presses **Put on air**, and the caller's page turns on their camera and microphone at once: they appear next to the host for everyone. **Cut microphone** silences a caller from the server, and **Drop** ends the segment and sends them back to the audience. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 55 hours a month of a show with a host, a caller and 23 viewers during the beta** (25 people, 720p, video not moderated), and the free allowance alone about 27 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=call-in-show&project-name=call-in-show&repository-name=call-in-show&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, asks for your API key secret and the host passcode, and adds an Upstash Redis database for the line of callers (on Vercel each request may run in a new instance, so memory does not hold it).

| File | What it does |
| --- | --- |
| [`lib/show.ts`](lib/show.ts) | The show: callers and their state (waiting, on air, done), the viewer's token, and **Put on air**, **Drop** and **Cut microphone** with the REST API |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: the token for the viewer's page, watch only or on air, decided from the store |
| [`app/api/call-in/route.ts`](app/api/call-in/route.ts), [`app/api/hang-up/route.ts`](app/api/hang-up/route.ts) | `POST`: join the line; leave the line or the air |
| [`app/api/me/route.ts`](app/api/me/route.ts) | `GET`: the viewer's state and place in line; gives a new viewer their id cookie |
| [`app/api/host/`](app/api/host/) | The host's routes: sign in, token, the line, **Put on air**, **Drop**, the microphone |
| [`app/show.tsx`](app/show.tsx) | The audience's page: watch, call in, the cue message, going on air and back |
| [`app/host/console.tsx`](app/host/console.tsx) | The host's console: go live, the caller on air, the line |
| [`app/stage.tsx`](app/stage.tsx) | The host large and the caller on air beside, with `@purpleume/react` |
| [`lib/host.ts`](lib/host.ts) | The host's sign-in with `HOST_PASSCODE` and a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/call-in-show
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`. Start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/host, sign in with the passcode and press **Go live**.
5. Open http://localhost:3000 in a private window (or another browser). You see the host. Type a name and a topic and press **Call in**. On the host's page the caller appears under **In line**; press **Put on air**. The caller's page shows **ON AIR** and both of you see each other. Try **Cut microphone**, then **Drop**: the caller is back in the audience. Use headphones or mute the speakers, or the windows will feed back.

Without Upstash, the line lives in the memory of the server and is lost on restart.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `call-in-show/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **One room, two kinds of token.** Everyone is in the show's room (`SHOW_ROOM`, `call-in-show` by default). A viewer's page asks `POST /api/token`, and the server looks the viewer up in the store: in the audience or in line, the token is watch only (`publish: false`, no sources) with the viewer's cookie id as identity; on air, it allows the camera and the microphone. Grants are fixed when a token is minted, so going on air means joining again with a new token.
2. **Calling in.** `POST /api/call-in` stores the caller with their name and topic and adds their id to the line. The host's console reads the line every two seconds.
3. **Put on air.** The server marks the caller on air with a new identity for this turn (`<viewer id>.air-<random>`), then sends a message on the topic `cue` to the viewer's identity with `rooms.sendMessage`. The viewer's page receives it with `useMessages('cue')`, accepts it only without `from` (only the server sends those), and connects again: the token it now gets can publish, and the page starts the camera and the microphone. The page also asks `/api/me` every four seconds, so a page that missed the cue still goes on air.
4. **Cut microphone.** `participants.mute` with `sources: ['microphone']` mutes the caller's microphone from the server. The caller's page sees `mutedByServer` and cannot unmute it; only the server can, with **Restore microphone**. The mute holds for that identity until the room closes.
5. **Drop.** The server marks the caller done, then `participants.remove` with `ban: true` takes the on-air identity out of the room. The ban keeps an on-air token that the page may still hold from bringing them back. The page sees the disconnect, asks the server what it is now, and joins again as a viewer with its own identity.

## Before you go live

- **Your sign-in.** Replace the passcode in `lib/host.ts` with your auth library, and give callers an account, so a caller's name and number come from your records and a troublemaker cannot call in again under a new cookie.
- **Screening.** Here the host puts callers on air directly. Many shows have a producer talk to each caller first: give the producer their own sign-in and a one-to-one room per caller (`screen-<caller id>`), and only then move the caller to the show's line.
- **Room size.** Viewers count toward the room size of your plan (Free 10, Pro 25, Business 100 participants). For a larger audience, keep the room for the host and the callers and send the show out another way, for example over [WHEP](https://purpleume.com/docs/whep/) or HLS.
- **What callers say.** purpleUMe moderation checks video, not speech. **Cut microphone** is the host's tool for that.
- **Rate limits.** Add your platform's rate limiting in front of `/api/call-in` and `/api/token`, and set a spending limit in the dashboard.
- **The secret.** Keep it in server code only (route handlers, server components). Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Set `HOST_PASSCODE` in `.env` or the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| The show has not started yet | The host has not pressed **Go live**, or their camera was refused |
| The caller goes on air only after a few seconds | The cue did not reach the page (it was reconnecting); the four-second check caught it |
| `room_full` or a viewer cannot join | The room is at your plan's room size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a stand-in for the REST client: the viewer cookie and the watch-only token, calling in and the line, the host's sign-in and token, **Put on air** (a new identity that can publish and a cue to that viewer only), one caller on air at a time, **Drop** with a ban and the watch-only token after it, **Cut microphone**, and `GET /healthz`. No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
