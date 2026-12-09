# Live shopping

A host goes live from the browser and presents products. Pressing **Show now** in the studio puts that product's card, with its price and the stock left, on every viewer's screen. Viewers comment, the host pins a comment, and **Buy** opens a checkout sheet over the video while the stream keeps playing. Built with the Next.js App Router, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser and [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server) in the route handlers.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours of shows a month during the beta** (the host and 24 viewers, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 hours after it. Every viewer is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-commerce&project-name=live-commerce&repository-name=live-commerce&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the card on screen, the stock and the orders, and asks for two values: your API key secret, and the passcode the host joins with.

| File | What it does |
| --- | --- |
| [`app/api/show/route.ts`](app/api/show/route.ts) | The host's **Show now**: the card is made from the catalog on the server and sent to everyone with `rooms.sendMessage` on the topic `product` |
| [`app/api/buy/route.ts`](app/api/buy/route.ts) | **Buy**: takes one from the stock (never more than there is) and sends the new count on every card |
| [`app/show.tsx`](app/show.tsx) | Client component: the studio and the watch page, comments (`room.sendMessage` on `comment`), the pinned comment and the checkout sheet |
| [`app/api/token/route.ts`](app/api/token/route.ts) | The host publishes camera and microphone; viewers get `publish: false` with the `message` grant, so they can comment but not appear on camera |
| [`lib/products.ts`](lib/products.ts), [`lib/shop.ts`](lib/shop.ts) | Today's products, the card on screen, stock and orders |
| [`app/api/join/route.ts`](app/api/join/route.ts), [`lib/session.ts`](lib/session.ts) | Your name, and the host passcode for the host, in a signed cookie |
| [`lib/kv.ts`](lib/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`render.yaml`](render.yaml) | The Render Blueprint |

## Run it

You need Node.js 20.9 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env.local` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-commerce
   npm install
   cp .env.example .env.local
   ```

3. Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000, enter a name and the host passcode, and join: you are live. In a private window (or another browser), join with a name and no passcode: you watch.
5. In the studio, press **Show now** next to a product. The card appears under the viewer's video. As the viewer, write a comment, then press **Buy** and **Place order (demo)**: the card shows one fewer left and one more sold, on every screen. As the host, press **Pin** next to a comment.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the stock and the orders live in the memory of the server and start again when it restarts.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `live-commerce/render.yaml`. Render asks for the values, builds the app and checks `GET /healthz`.

## How it works

1. **Two roles.** `/api/token` reads the session and mints a token for the room `SHOW_ROOM`. The host gets `sources: ['camera', 'microphone']`; viewers get `publish: false` with the `message` grant. The identity starts with the role (`host-...`, `viewer-...`).
2. **The card comes from the server.** **Show now** posts the product id to `/api/show`. The route checks that the session is the host's, builds the card from `lib/products.ts` and the stock in the store, and sends it with `rooms.sendMessage(room, { topic: 'product', payload })`. The host's browser never sends a price.
3. **Only the server's cards count.** Messages sent through the REST API arrive without `from`. Pages accept `product` only without `from`, so a viewer cannot put a fake card on other screens.
4. **Late viewers.** A viewer who joins after **Show now** reads the card on screen from `GET /api/show`.
5. **Comments and the pin.** Comments are `room.sendMessage(text, { topic: 'comment' })` to everyone. **Pin** is a message on the topic `pin` from the host's page; viewers show it only when `from.identity` is the host's, which purpleUMe fills in.
6. **Buy.** The sheet opens over the video, so the stream keeps playing. **Place order** posts to `/api/buy`, which accepts only the product on screen, takes one from the stock under a short lock (eight items, eight orders, however many press at once), and sends the updated card on `product`.
7. **Simulcast.** The host's camera is sent in several layers; a viewer on a phone receives a smaller one, a viewer on a fast connection the full one, without any code here.

## Before you go live

- **Checkout.** The order here is a demo and takes no payment. In `/api/buy`, create the checkout instead (for example a Stripe Checkout Session with the product's price from your database), and run the part after `order()`, the stock and the card update, from the payment's webhook once it is paid. Verify that webhook's signature on the raw body.
- **Room size.** Every viewer is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. The next viewer is refused with `limit_exceeded`.
- **Your catalog.** Replace `lib/products.ts` with your products and keep reading the price and stock on the server.
- **The host passcode.** Give your hosts accounts in your sign-in instead, and keep the passcode long. Wrong passcodes are limited per address; behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot.
- **Comments.** They are not stored and not filtered. Add your own word filter, and keep them in your database if you need a record.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** Keep it in server code only. Never give it a name that starts with `NEXT_PUBLIC_`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env.local` and restart, or add it to the project's environment variables |
| `wrong host passcode` | Check `HOST_PASSCODE`; it must be at least 12 characters, or nobody can host |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| The card does not appear | Press **Show now** while the viewer is in the room, or reload: the card on screen is read from the server |
| `this product is not on the show any more` | The host showed another product; buy from the card on screen |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the token route (grants by role, no session, the host passcode and its minimum length), of **Show now** with a stand-in for the REST client (host only, the card from the catalog, sent to everyone, a room that is not open), and of **Buy** (the stock and sold count on the card, only the product on screen, ten buyers for eight items). No request goes to purpleUMe.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/).
