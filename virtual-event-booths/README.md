# Virtual event with a main stage and sponsor booths

A one-day online conference. Speakers present on the main stage with their camera and slides while attendees watch; between talks, attendees walk through the expo hall and drop into sponsor booths, where staff and visitors talk on camera and chat. The stage and every booth are separate purpleUMe rooms, and moving between them is a new connection with a new token. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 37 hours of this event a month during the beta** (25 people on the stage, the Pro plan's room size, and three booths of four people, 720p, video not moderated), and the free allowance alone about 18 hours after it. Every person in a room counts toward its size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=virtual-event-booths&project-name=virtual-event-booths&repository-name=virtual-event-booths&env=PURPLEUME_API_SECRET,SPEAKER_PASSCODE,STAFF_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20passcodes%20of%20at%20least%2012%20characters%20for%20speakers%20and%20booth%20staff&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the booth visit counts, and asks for three values: your API key secret, the passcode speakers get their badge with, and the passcode of booth staff.

| File | What it does |
| --- | --- |
| [`lib/program.ts`](lib/program.ts) | The agenda and the sponsor booths: a stand-in for your database |
| [`app/api/token/route.ts`](app/api/token/route.ts) | One token route for the stage or a booth: speakers publish camera, microphone and screen on stage, everyone else watches it with `publish: false`; in a booth everyone has camera, microphone and chat |
| [`lib/event.ts`](lib/event.ts) | Room names (`<EVENT_ID>-stage`, `<EVENT_ID>-booth-<id>`), the passcodes and their limit |
| [`app/use-room.ts`](app/use-room.ts) | Joins a room with `Room.connect(token, { getToken, messages: true })` while a view is on the page, and leaves it when the view goes away |
| [`app/stage.tsx`](app/stage.tsx), [`app/booth.tsx`](app/booth.tsx), [`app/hall.tsx`](app/hall.tsx) | The main stage (cameras, slides, agenda, announcements), a booth (cameras and chat on the topic `chat`), and the expo hall |
| [`app/api/hall/route.ts`](app/api/hall/route.ts) | How many people are in each booth and on stage, from `rooms.listAll` |
| [`app/api/announce/route.ts`](app/api/announce/route.ts) | A speaker's announcement, sent with `rooms.sendMessage` on the topic `announce` to the stage and every open booth |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/visits.ts`](lib/visits.ts) | `participant.joined`, verified on the raw body, counted as booth visits and unique visitors |
| [`app/api/join/route.ts`](app/api/join/route.ts), [`lib/session.ts`](lib/session.ts) | The badge desk: your name and role in a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/virtual-event-booths
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a `SPEAKER_PASSCODE` and a `STAFF_PASSCODE` of at least 12 characters each, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, enter a name and the speaker passcode, and press **Get your badge**: you are on the main stage with your camera on. Press **Share slides** to present a tab or window.
5. In a private window (or another browser), get a badge with no passcode. You watch the speaker on the stage. On the speaker's page, type "Next talk in 5 minutes" and press **Announce**: it appears on the attendee's page.
6. As the attendee, press **Expo hall**, then **Join booth** next to Datapipe. In a third window, get a badge with the staff passcode, open the hall (it shows 1 inside Datapipe) and join the same booth. The two see each other and can chat.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `virtual-event-booths/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **One room per place.** The stage is the room `<EVENT_ID>-stage` and each booth the room `<EVENT_ID>-booth-<id>`. The browser asks `/api/token` for `"stage"` or `"booth:<id>"`; the server looks the booth up in its list, so nobody can name a room that is not on the program.
2. **Grants by place and role.** On the stage, speakers get `sources: ['camera', 'microphone', 'screen']` and everyone else `publish: false`, so the stage only carries the speakers. In a booth, staff and visitors all get camera and microphone and the `message` grant for the chat. The identity starts with the role (`speaker-...`, `staff-...`, `attendee-...`), so pages show who is a speaker and who works at the booth.
3. **Moving around.** Only the stage and a booth are rooms; the hall is a list. When an attendee leaves the stage for a booth, the stage view goes away and leaves its room (`room.disconnect()`), and the booth view connects with a token for the booth. A busy booth never affects the stage.
4. **Who is inside.** `/api/hall` lists the project's open rooms with `rooms.listAll` and shows each booth's `participantCount`. A room that is not open has nobody in it: rooms start when the first person joins and end when the last one leaves.
5. **Announcements.** A speaker's **Announce** posts to `/api/announce`, which checks the role and sends the text with `rooms.sendMessage(room, { topic: 'announce', payload })` to the stage and to every booth that is open. A message sent through the REST API arrives without `from`; pages show `announce` only then, so an attendee cannot fake one from a booth.
6. **Booth chat.** Visitors and staff send lines with `room.sendMessage(text, { topic: 'chat' })`. Messages are not stored: whoever joins later does not see earlier lines.
7. **Visit counts.** With a webhook endpoint set up, every `participant.joined` for a booth room is verified on the raw body (`request.text()`), de-duplicated on the event id and counted, once per visit and once per person. Staff are not counted. Staff and speakers see the counts in the hall.

## Webhooks

The visit counts are optional; the event works without them.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `participant.joined`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

## Before you go live

- **Room size.** The stage is where size matters: everyone watching is a participant, 10 per room on the Free plan, 25 on Pro, 100 on Business; the next person is refused with `limit_exceeded`. Booths are small groups. For a larger audience, add a program that joins the stage room and writes HLS, as the [webrtc-to-hls](../webrtc-to-hls/) example does with the Go SDK, and play that to the people beyond the room size.
- **Badges.** Here anyone with the address gets a badge. Check your ticket list in `/api/join` (or replace it with your sign-in) before you set the session; the token route only trusts the session.
- **The passcodes.** Every speaker shares one passcode, every booth's staff another. Give each speaker and each sponsor's staff an account in your sign-in instead, and limit staff to their own booth. Wrong passcodes are limited per address; behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot.
- **Slides with sound.** Screen share audio is not sent: tell speakers that a video they play during the talk will be silent for the audience.
- **Rehearse.** Run the stage with every speaker the day before, to check cameras, microphones and screen sharing.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Keep it in server code only. Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `wrong passcode` | Check `SPEAKER_PASSCODE` and `STAFF_PASSCODE`; each must be at least 12 characters, or it lets nobody in |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `No speaker is on stage right now.` | Get a badge with the speaker passcode in another window |
| `Announced in 0 room(s).` | Nobody is in any room of this event yet, or `EVENT_ID` differs between deployments |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| The visit counts stay at 0 | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token route (grants by place and role, an unknown booth or a raw room name, no session, a forged cookie, the passcodes and their limit), of the announcements and the hall with a stand-in for the REST client (speakers only, open rooms only, a room that closes before the send), and of the webhook (signature, a changed body, duplicates, staff and the stage not counted). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
