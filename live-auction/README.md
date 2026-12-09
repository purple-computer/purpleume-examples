# Live video auction in Next.js

An auctioneer presents each lot on camera while bidders watch from their browsers and press **Bid**. Every bid goes to the Next.js server, which checks it against the open lot in one atomic step. Only accepted bids are announced to the room, as messages from the server, so every screen shows the same leading bid and no bidder can announce one of their own. Built on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) and [`@purpleume/react`](https://www.npmjs.com/package/@purpleume/react).

**On the Pro plan, the free allowance and the beta credit cover about 135 hours of a ten-person auction a month during the beta** (the auctioneer and nine bidders, 720p, video not moderated), and the free allowance alone about 65 hours after it. Every bidder watching counts as a participant. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-auction&project-name=live-auction&repository-name=live-auction&env=PURPLEUME_API_SECRET,AUCTIONEER_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20auctioneer&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the auction, and asks for two values: your API key secret and the auctioneer's passcode. [`render.yaml`](render.yaml) deploys it to Render instead.

| File | What it does |
| --- | --- |
| [`app/api/bid/route.ts`](app/api/bid/route.ts) | `POST`: a registered bidder's bid, checked in one atomic step, then announced to the room |
| [`lib/announce.ts`](lib/announce.ts) | `rooms.sendMessage` with the topic `auction`: the state after every change, numbered with `seq` |
| [`lib/auction.ts`](lib/auction.ts) | The rules: the lowest bid a lot accepts, whole amounts, reading the messages |
| [`lib/store.ts`](lib/store.ts), [`lib/redis-store.ts`](lib/redis-store.ts) | The auction: in memory on your computer, in Redis (Lua scripts, one step each) when it is deployed |
| [`app/api/token/route.ts`](app/api/token/route.ts) | `POST`: the auctioneer publishes camera and microphone; bidders get `publish: false` and `message: false` |
| [`app/api/auctioneer/lot/route.ts`](app/api/auctioneer/lot/route.ts), [`app/api/auctioneer/close/route.ts`](app/api/auctioneer/close/route.ts) | Opening the next lot and closing it ("Sold!") |
| [`app/api/lot/route.ts`](app/api/lot/route.ts) | `GET`: the state now, for a page that joins, reconnects or missed a message |
| [`app/auction.tsx`](app/auction.tsx) | `useAuction`: the state from the server, kept current by its messages, with gaps detected by `seq` |
| [`app/bidder.tsx`](app/bidder.tsx), [`app/auctioneer/console.tsx`](app/auctioneer/console.tsx) | Client Components: the bidder's floor and the auctioneer's console |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-auction
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `AUCTIONEER_PASSCODE`, then start the app:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000/auctioneer, sign in with the passcode and press **Go live**. Describe a lot and press **Open bidding**.
5. In two private windows (or other browsers), open http://localhost:3000, register with a name and press **Enter the auction**. Press **Bid** in one window: both windows and the auctioneer show the new leading bid. Bid less than the next increment in the other and the server refuses it. Press **Sold!** on the auctioneer's page.

Use headphones or mute the speakers, or the windows will feed back. On your computer the auction is kept in memory, so it is gone when the server restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `live-auction/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`. With one instance the auction can stay in memory, but it is lost on every deploy: set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to keep it.

## How it works

1. **Who may do what.** The auctioneer signs in with the passcode; bidders register with a name, and the server makes their identity (`b-<uuid>`). Both are kept in a signed, HTTP-only cookie. The auctioneer's token allows `camera` and `microphone`; a bidder's token is `publish: false, message: false`. Bidders watch, and purpleUMe refuses anything they try to publish or send to the room.
2. **Bids go to the server.** **Bid** posts the amount to `POST /api/bid`. The button is disabled while the request is on its way, so a double click bids once.
3. **One atomic check.** The store checks that a lot is open and that the amount is at least the starting price, or the leading bid plus the increment, and records the bid in the same step: a Lua script in Redis, a single synchronous function in memory. Two bids of the same amount that arrive together cannot both win; the second gets `409` with the new minimum.
4. **Announced by the server.** After an accepted bid, a new lot or a close, the server sends the whole state to the room with `rooms.sendMessage(room, { topic: 'auction', payload })`. A message from the server arrives without `from`; the pages apply only such messages.
5. **No gaps.** Every state has `seq`, one more than the last. A page applies a message only if it is newer than what it shows, and when one is missing it loads `GET /api/lot`. Messages are not stored, so a page also loads the state when it joins, when its messages open (anything sent before that did not reach it) and after a reconnect.
6. **The hammer.** **Sold!** closes the lot: `sold` with a bid, `unsold` without. Bids after that answer `no lot is open`.

## Before you go live

This example shows the mechanics. Running an auction is your responsibility:

- **Registration.** Replace the name form with your registration: identity checks, a card on file or a deposit, and an approved limit per bidder that the bid check also compares against. Keep the rule that the server makes the identity.
- **Payment.** Charge the winner after the sale with your own checkout, with the buyer's premium and taxes your rules set.
- **Rules.** The auctioneer's video and the bid messages travel separately, so a bid can appear on screen slightly before or after it is called. Make the on-screen leading bid the reference, and say so in the auction's terms. Consider a short extension when a bid arrives in the last seconds.
- **Several auctions.** This example has one room and one lot at a time. For several, keep a room name and keys per auction.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100, and every bidder counts. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Do not give the API key secret or the passcode a name that starts with `NEXT_PUBLIC_`. Next.js puts those values in the browser's code.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `Set AUCTIONEER_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Add an Upstash Redis database` | On Vercel the auction needs Redis: add Upstash under Storage in the project, and deploy again |
| `Someone bid first` | Another bid was accepted before yours. The message gives the lowest bid now |
| `no lot is open` | The auctioneer has not opened a lot, or closed it |
| `close the open lot first` | Press **Sold!** (or **Close without a sale**) before opening the next lot |
| `The auction room is full` | The room is full for your plan. See Room size above |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the bid rules (starting price, increment, closed lots, whole amounts), of the in-memory store (one open lot, numbered changes, two equal bids at once), and of the routes with a stand-in for the REST client (the tokens' grants, the messages sent for accepted bids and none for refused ones, auctioneer-only and bidder-only routes, a bid when nobody is in the room). No request goes to purpleUMe.

More: [React SDK](https://purpleume.com/docs/react-sdk/), [messages](https://purpleume.com/docs/messages/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
