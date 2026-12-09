# Private wedding livestream with a guest book

Relatives who cannot travel watch the ceremony from home. Each household gets an invitation link with its own code; the page asks once who is watching, then plays the ceremony from the venue. Guests write in a guest book beside the video, everyone watching sees each entry as it is written, and the couple keeps them all afterwards. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 27 two-hour livestreams a month during the beta** (the venue and 24 guests, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 13 after it. The venue and every guest are participants and count toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=wedding-livestream&project-name=wedding-livestream&repository-name=wedding-livestream&env=PURPLEUME_API_SECRET,VENUE_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20venue%20camera%20and%20the%20keepsake%20page&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the guest book and the list of who watched, and asks for two values: your API key secret, and the passcode of the venue camera and the keepsake page.

| File | What it does |
| --- | --- |
| [`lib/guests.ts`](lib/guests.ts) | The guest list, one entry per household, and its invitation codes (an HMAC of the household, so nothing is stored) |
| [`app/w/[code]/`](app/w/[code]/) | The link on the invitation: asks who is watching, then shows the watch page |
| [`app/api/token/route.ts`](app/api/token/route.ts) | Guests get `publish: false` tokens, at most 3 viewers per invitation at a time (counted with `participants.list`); the venue gets camera and microphone |
| [`app/watch.tsx`](app/watch.tsx) | Plays the ceremony, a large **Tap to hear the ceremony** button on `playbackBlocked`, keeps the screen on, and the guest book |
| [`app/api/guestbook/route.ts`](app/api/guestbook/route.ts) | Keeps an entry, then sends it to everyone watching with `rooms.sendMessage` on the topic `guestbook` |
| [`app/venue/page.tsx`](app/venue/page.tsx) | A phone or laptop at a small ceremony sends its camera and microphone |
| [`scripts/stream-key.ts`](scripts/stream-key.ts) | Prints the OBS settings for a camera and the sound desk, over WHIP |
| [`app/keepsake/page.tsx`](app/keepsake/page.tsx), [`app/api/end/route.ts`](app/api/end/route.ts) | For the couple: every entry, who watched, and **End the stream** (`rooms.close`) |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/watched.ts`](lib/watched.ts) | `participant.joined`, verified on the raw body, into the list of who watched |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.12 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/wedding-livestream
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a `VENUE_PASSCODE` of at least 12 characters, then start the application:

   ```sh
   npm run dev
   ```

4. In a second terminal, print the invitation links of the households in [`lib/guests.ts`](lib/guests.ts):

   ```sh
   npm run codes
   ```

5. Open http://localhost:3000/venue, enter the venue passcode and press **Go live**: your camera is the ceremony.
6. In a private window (or another browser), open one of the invitation links, type who is watching and press **Watch the ceremony**. Write in the guest book: the entry shows on every guest's page.
7. Open http://localhost:3000/keepsake in the venue's window to read the guest book, and press **End the stream** when the day is over.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the guest book lives in the memory of the server and is empty again when it restarts.

### With OBS at the venue

A camera and a feed from the venue's sound desk into OBS Studio sound far better than a phone at the back of the room. Print the settings and enter them under **Settings > Stream** in OBS:

```sh
npm run stream-key
```

The bearer token can publish into the ceremony room for 6 hours: treat it like a password. Set up the encoder as in the [OBS example](../obs-broadcast/#obs-encoder-settings) (H.264 baseline without B-frames, Opus audio). OBS and the venue page use the same identity, so whichever starts last takes over.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `wedding-livestream/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Invitation codes.** Each household in `lib/guests.ts` has a code made from its id with a key derived from your API key secret. `npm run codes` prints the links; `/api/invite` checks a code by making the codes again, and limits wrong tries per address. Nothing about the codes is stored.
2. **Who is watching.** The page asks for the names once and `/api/invite` puts the household and the names in a signed cookie. The token route and the guest book trust only that cookie.
3. **Viewer tokens.** `/api/token` mints a token for the room `WEDDING_ROOM` with `publish: false` and `message: false`: guests watch, listen and receive the guest book, and cannot send anything into the room. The identity is `guest-<household>-<session>`.
4. **A code passed around.** Before minting, the route lists the participants of the room with the REST API and counts the identities of that household. A fourth viewer with the same code is refused until one of the three leaves. A room that is not open yet has nobody in it.
5. **The venue.** The venue page and OBS publish as the identity `venue`, with camera and microphone only. Every token of the room asks for `maxResolution: '720p'`.
6. **Sound.** Browsers start sound only after the visitor has tapped the page. When the SDK reports `playbackBlocked`, the page shows a large button that calls `room.resumePlayback()` inside the click. The page also asks for a screen wake lock, so a phone on a stand does not go dark during the vows.
7. **The guest book.** `/api/guestbook` takes the household and the names from the session, keeps the entry, then sends it to the room with `rooms.sendMessage(room, { topic: 'guestbook', payload })`. A message sent through the REST API arrives without `from`, and the page accepts the topic only without `from`. A page that opens late reads the earlier entries from `GET /api/guestbook`.
8. **After the day.** The keepsake page shows every entry and, with the webhook set up, the households who watched. **End the stream** closes the room with `rooms.close`, which disconnects the venue and every guest; their pages say that the stream has ended.

## Webhooks

The list of who watched is optional; the livestream and the guest book work without it.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `participant.joined`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route verifies the signature on the raw body (`request.text()`), remembers each event id for a week, and keeps only guests of the ceremony room.

## Before you go live

- **Your guest list.** Replace the households in `lib/guests.ts` with yours, or read them from your database. A new API key secret means new codes, so print the invitations with the key you will use on the day.
- **Room size.** The venue and every guest are participants: 10 per room on the Free plan, 25 on Pro, 100 on Business. Count about two viewers per household, and choose the plan before the invitations go out; the next person is refused with `limit_exceeded`.
- **Viewers per invitation.** `VIEWERS_PER_CODE` in `lib/wedding.ts` is 3. The count is taken when a token is minted, so two people opening the same link at the same moment can both get in.
- **Read the guest book first if you need to.** purpleUMe does not moderate chat text. For a family wedding, entries are shown at once; if the link may reach strangers, keep entries until the couple or a friend approves them.
- **Recording.** purpleUMe does not record the stream. For a recording, record locally in OBS at the venue.
- **The venue passcode.** It opens the venue camera and the keepsake page. Keep it long, and share it only with the person running the camera and the couple. Wrong passcodes are limited per address; behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot.
- **Rehearse.** Go live the day before from the venue, on the venue's network, and watch from a phone on mobile data.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Keep it in server code only. Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `this invitation code is not on the guest list` | Print the links again with `npm run codes` and the API key secret the app uses |
| `wrong venue passcode` | Check `VENUE_PASSCODE`; it must be at least 12 characters, or nobody can stream |
| `3 people are already watching with this invitation` | One of them has to close the page first, or raise `VIEWERS_PER_CODE` |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| "The ceremony will start soon." does not change | Nobody is sending from the venue: press **Go live** on `/venue`, or start streaming in OBS |
| No sound | Press **Tap to hear the ceremony**, and check the volume of the device |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size; wait for someone to leave, or move to a larger plan |
| Who watched stays empty | Set up the webhook endpoint and `PURPLEUME_WEBHOOK_SECRET`; on your computer, purpleUMe cannot reach `localhost` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the invitation codes and the token route (a code on the list, a wrong code and its limit, no session, a forged cookie, the grants of guests and of the venue, the venue passcode), of the viewer limit with a stand-in for the REST client (three per invitation, a reconnect, a room that is not open), of the guest book (kept then sent, the household from the session, empty, too long, too often, guests only), of ending the stream, and of the webhook (signature, a changed body, duplicates, the keepsake list). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [WHIP](https://purpleume.com/docs/whip/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
