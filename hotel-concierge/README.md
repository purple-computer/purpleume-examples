# Hotel concierge: a video desk reached from a QR code, in Next.js

A card on the desk of each hotel room carries a QR code. The guest scans it, the phone browser opens the guest page, and they choose a **Voice call** or a **Video call**. The concierge sees the request on the desk page with the room number, presses **Answer**, and both are in a call; during it the concierge can send notes (a restaurant, a time, a confirmation number) that stay on the guest's screen after the call. The code on the card belongs to the current stay: checkout makes it stop working, and check-in prints a new one. The queue is the app's own state: the server mints the guest's token only once the concierge has answered. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting costs nothing: the guest joins a room only when the concierge answers. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=hotel-concierge&project-name=hotel-concierge&repository-name=hotel-concierge&env=PURPLEUME_API_SECRET,CONCIERGE_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20concierge&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the stays and the requests, and asks for two values: your API key secret and the concierge's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/guest/[code]/token/route.ts`](app/api/guest/[code]/token/route.ts) | `POST`: the guest's token, only once the concierge has answered and while the code belongs to a current stay; the microphone only for a voice call |
| [`app/api/guest/[code]/request/route.ts`](app/api/guest/[code]/request/route.ts) | Asking for the concierge, where the request is (asked every few seconds), cancelling |
| [`app/api/desk/answer/route.ts`](app/api/desk/answer/route.ts), [`app/api/desk/token/route.ts`](app/api/desk/token/route.ts) | The concierge answers a guest (a new room for the call) and gets a token for it, with the message grant for the notes |
| [`app/api/desk/end/route.ts`](app/api/desk/end/route.ts) | Ending the call: the request first, then `rooms.close`, which disconnects both sides |
| [`app/api/desk/stays/route.ts`](app/api/desk/stays/route.ts), [`app/api/desk/qr/route.ts`](app/api/desk/qr/route.ts) | Check-in (a new code for the room's card), checkout (the code stops working, open calls are closed), the QR code as SVG |
| [`app/api/webhooks/purpleume/route.ts`](app/api/webhooks/purpleume/route.ts), [`lib/webhook.ts`](lib/webhook.ts) | `participant.left` and `room.finished`: the request is finished even if the desk page was closed |
| [`lib/desk.ts`](lib/desk.ts) | The stays and the requests, kept by [`lib/kv.ts`](lib/kv.ts) in memory or in Redis |
| [`app/g/[code]/page.tsx`](app/g/[code]/page.tsx) | Client Component: the guest's page on the phone, from the two buttons to the call and the notes |
| [`app/desk/page.tsx`](app/desk/page.tsx) | Client Component: the desk with the waiting guests, the call, the notes and the rooms |
| [`app/call.tsx`](app/call.tsx) | The call, with a tap-to-hear button when the phone blocks sound |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/hotel-concierge
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `CONCIERGE_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/desk and sign in with the passcode. Press **Check in** next to room 101.
5. Open the **Guest page** link of room 101 in a private window (or scan the **QR card** with a phone on the same network, after starting the app with `npm run dev -- --hostname 0.0.0.0` and opening the desk at your computer's address). Press **Video call**.
6. On the desk press **Answer**, then **Talk now** on the guest page. Type a note on the desk and press **Send**: it appears on the guest page. Press **End call**; the note stays.

Use headphones or mute the speakers, or the windows will feed back. Phone browsers allow the camera and microphone only on `https://` pages (or `localhost`): to try it with a phone, deploy it or use a tunnel. On your computer the stays and requests are kept in memory, so they are gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `hotel-concierge/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the state can stay in memory, but it is lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep it.

## How it works

1. **The card.** Check-in gives the hotel room a random code of 24 characters; the QR code holds the address `/g/<code>`. The code is not a purpleUMe token and lets nobody into a room: it only lets the holder ask for the concierge, and only while it belongs to the current stay.
2. **Asking.** `POST /api/guest/<code>/request` checks the code, stores a request with the room number and the choice of voice or video, and puts the request id in a signed, HTTP-only cookie, so only that phone can pick up the call.
3. **The queue is a check.** `POST /api/guest/<code>/token` answers 409 until the concierge has answered, and 410 once the request has ended or the guest has checked out. Then it mints a token for the room of this call, `concierge-<uuid>`, which nobody types or sees.
4. **Voice or video.** A voice call's token allows the `microphone` source only, so the guest's camera cannot come on by mistake; a video call's allows `camera` and `microphone`. The concierge always publishes the camera.
5. **Sound on phones.** The guest presses **Talk now**, which is the touch phone browsers want before they play sound. If one still blocks it, `usePlaybackBlocked` shows **Tap to hear the concierge**.
6. **Notes.** The concierge's token has the `message` grant; the guest's does not, and receives without it. Notes go to the room on the topic `notes`, and the guest page keeps them after the call ends. purpleUMe does not store messages: store a copy in your system if the concierge needs one.
7. **Ending.** **End call** finishes the request first, so the guest gets no new token, then closes the room with `rooms.close`. Both pages are disconnected with `room_closed`. Checkout does the same for the room's open calls.

## Webhooks

The webhook is optional. Without it, the desk shows that the guest left the call and the concierge presses **End call**.

1. Deploy the app, so that it has a public `https://` address.
2. In the purpleUMe dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the events `participant.left` and `room.finished`.
3. Add its signing secret (`whsec_...`) to the environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route checks the signature on the raw body (`request.text()`), ignores repeated deliveries by their event id, and finishes the request whose guest left or whose room ended.

## Before you go live

- **Your property system.** Replace the **Check in** and **Check out** buttons with your property system's events, and print the card at check-in. Keep the rule that a code belongs to one stay.
- **Your sign-in.** Replace the concierge passcode with your staff accounts.
- **What the desk sees.** The desk shows the room number and the request, not the guest's name. If the concierge needs to know who is calling, ask by voice or look the stay up in your system.
- **Several concierges.** This desk takes one call at a time. For several desks, give each concierge an identity of their own and let **Answer** pick the desk.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set CONCIERGE_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the state needs Redis: add Upstash under Storage in the project, and deploy again |
| `This card is not active` | The room was checked out, or the card is from an earlier stay. Press **Check in** on the desk for a new card |
| `the concierge has not answered yet` | The request is still waiting; the concierge has to press **Answer** |
| No sound on the phone | Tap **Tap to hear the concierge**; check that the phone is not in silent mode |
| `device_permission_denied` | Allow the microphone (and the camera for a video call) for the site in the browser; phones need `https://` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the routes with a stand-in for the REST client (no token while waiting, the token's room and grants for voice and video, one call at a time at the desk, ending closes the room, checkout stops the card, a guest cookie works with its own code only, desk-only routes, a forged cookie) and of the webhook (the guest leaving finishes the request once, a wrong signature or a changed body is refused). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/), [concepts](https://purpleume.com/docs/concepts/).
