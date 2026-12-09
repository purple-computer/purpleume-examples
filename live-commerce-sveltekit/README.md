# Live shopping (SvelteKit)

The [live-commerce](../live-commerce/) example written as a SvelteKit application. A host goes live from the browser and presents products. Pressing **Show now** in the studio puts that product's card, with its price and the stock left, on every viewer's screen. Viewers comment, the host pins a comment, and **Buy** opens a checkout sheet over the video while the stream keeps playing. Server code (a form action and `+server.ts` endpoints) uses [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server); the page uses [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) in the browser.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours of shows a month during the beta** (the host and 24 viewers, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 hours after it. Every viewer is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-commerce-sveltekit&project-name=live-commerce-sveltekit&repository-name=live-commerce-sveltekit&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the card on screen, the stock and the orders, and asks for two values: your API key secret, and the passcode the host joins with. Vercel sets `VERCEL=1` while it builds, and [`vite.config.ts`](vite.config.ts) picks `adapter-vercel` then; everywhere else the app builds with `adapter-node` into a Node.js server.

| File | What it does |
| --- | --- |
| [`src/lib/server/show.ts`](src/lib/server/show.ts) | What the server decides: joining with or without the host passcode, the token by role, the host's **Show now** (the card is made from the catalog on the server and sent to everyone with `rooms.sendMessage` on the topic `product`) and **Buy** |
| [`src/routes/+page.server.ts`](src/routes/+page.server.ts), [`+page.svelte`](src/routes/+page.svelte) | The join form: a form action that sets the signed session cookie and answers with the role; the page then shows the studio or the watch page |
| [`src/routes/api/`](src/routes/api/) | The endpoints around `show.ts`: `token/+server.ts`, `show/+server.ts` (GET and POST), `buy/+server.ts` |
| [`src/lib/server/config.ts`](src/lib/server/config.ts), [`http.ts`](src/lib/server/http.ts) | The settings from `$app/env/private`, the REST client, the store, the session cookie and the JSON answers |
| [`src/lib/live-show.svelte.ts`](src/lib/live-show.svelte.ts) | The show in the browser as runes: joining, the host's camera and microphone, the card, comments (`room.sendMessage` on `comment`), the pin and Buy |
| [`src/lib/components/LiveShow.svelte`](src/lib/components/LiveShow.svelte) | The studio and the watch page, with the checkout sheet over the video; the call starts in `onMount` |
| [`src/lib/products.ts`](src/lib/products.ts), [`src/lib/server/shop.ts`](src/lib/server/shop.ts) | Today's products, the card on screen, stock and orders |
| [`src/lib/server/kv.ts`](src/lib/server/kv.ts) | The store: memory on one server, Upstash Redis when its variables are set |
| [`src/env.ts`](src/env.ts) | Declares the variables as private, read when the server starts |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The `adapter-node` server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.17 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-commerce-sveltekit
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:5173, enter a name and the host passcode, and join: you are live. In a private window (or another browser), join with a name and no passcode: you watch.
5. In the studio, press **Show now** next to a product. The card appears over the viewer's video. As the viewer, write a comment, then press **Buy** and **Place order (demo)**: the card shows one fewer left and one more sold, on every screen. As the host, press **Pin** next to a comment.

Use headphones or mute the speakers, or the windows will feed back. Without Upstash, the stock and the orders live in the memory of the server and start again when it restarts. A reload of the page shows the join form again; the stock and the card on screen stay.

`npm run build` writes the Node.js server to `build/`. To run it on your computer with `npm start`, also set `ORIGIN=http://localhost:3000` in `.env`: `adapter-node` assumes `https://` and otherwise refuses the join form as a cross-site submission.

## How it works

1. **Two roles.** The join form posts to a form action, which checks the host passcode and puts the name and the role in a signed, HttpOnly cookie. `/api/token` reads that cookie and mints a token for the room `SHOW_ROOM`. The host gets `sources: ['camera', 'microphone']`; viewers get `publish: false` with the `message` grant. The identity starts with the role (`host-...`, `viewer-...`).
2. **The card comes from the server.** **Show now** posts the product id to `/api/show`. The endpoint checks that the session is the host's, builds the card from `src/lib/products.ts` and the stock in the store, and sends it with `rooms.sendMessage(room, { topic: 'product', payload })`. The host's browser never sends a price.
3. **Only the server's cards count.** Messages sent through the REST API arrive without `from`. The page accepts `product` only without `from`, so a viewer cannot put a fake card on other screens.
4. **Late viewers.** A viewer who joins after **Show now** reads the card on screen from `GET /api/show`.
5. **Comments and the pin.** Comments are `room.sendMessage(text, { topic: 'comment' })` to everyone. Right after joining, the message channel can still be opening, so a send refused with `not_connected` is tried once more after a moment. **Pin** is a message on the topic `pin` from the host's page; viewers show it only when `from.identity` is the host's, which purpleUMe fills in.
6. **Buy.** The sheet opens over the video, so the stream keeps playing. **Place order** posts to `/api/buy`, which accepts only the product on screen, takes one from the stock under a short lock (eight items, eight orders, however many press at once), and sends the updated card on `product`.
7. **Simulcast.** The host's camera is sent in several layers; a viewer on a phone receives a smaller one, a viewer on a fast connection the full one, without any code here.

The decisions live in `src/lib/server` as plain functions that take the store, the REST client and the settings; the form action and the endpoints only read the request and call them. The SDK's `Room` changes in place, so `LiveShow` keeps it in a plain private field, out of `$state`, and counts its events in a `$state` number that the `$derived` view reads; Svelte never wraps the SDK's objects in proxies. The page renders the join form on the server; the call starts in `onMount`, which runs in the browser only, and ends in its cleanup. `src/lib/products.ts` is read by both sides: the host's product list in the page, and the prices and stock on the server.

## Deploy it

- **Vercel.** The button above. The app builds with `adapter-vercel` there, and each request can run in a new instance, so the stock must be in Redis: the endpoints answer `Add an Upstash Redis database to the project` on Vercel without it.
- **Render, or any container host.** The [`Dockerfile`](Dockerfile) builds the `adapter-node` server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. On Render: New > Blueprint, pick your copy of this repository, and set the Blueprint path to `live-commerce-sveltekit/render.yaml`. One instance keeps the stock in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## Before you go live

- **Checkout.** The order here is a demo and takes no payment. In `buy()` in `src/lib/server/show.ts`, create the checkout instead (for example a Stripe Checkout Session with the product's price from your database), and run the part after `order()`, the stock and the card update, from the payment's webhook once it is paid. Verify that webhook's signature on the raw body (`await request.text()` in a `+server.ts`).
- **Room size.** Every viewer is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. The next viewer is refused with `limit_exceeded`.
- **Your catalog.** Replace `src/lib/products.ts` with your products and keep reading the price and stock on the server.
- **The host passcode.** Give your hosts accounts in your sign-in instead, and keep the passcode long. Wrong passcodes are limited per address, from `getClientAddress()`. Behind your own proxy, set `ADDRESS_HEADER` (and `XFF_DEPTH`) for `adapter-node`, or every visitor has the proxy's address.
- **Comments.** They are not stored and not filtered. Add your own word filter, and keep them in your database if you need a record.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secrets.** Keep them private in `src/env.ts`. Do not mark them `public`, and do not use `$app/env/public` for them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `.env` and restart, or add it to the project's environment variables |
| `wrong host passcode` | Check `HOST_PASSCODE`; it must be at least 12 characters, or nobody can host |
| `Cross-site POST form submissions are forbidden` | On `npm start`, set `ORIGIN=http://localhost:3000`. Behind your own proxy, set `ORIGIN` to the public address, or `PROTOCOL_HEADER` and `HOST_HEADER` |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| The card does not appear | Press **Show now** while the viewer is in the room, or join again: the card on screen is read from the server |
| `this product is not on the show any more` | The host showed another product; buy from the card on screen |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the decisions in `src/lib/server` (grants by role, no session, the host passcode, its minimum length and the limit on wrong tries; **Show now** with a stand-in for the REST client: host only, the card from the catalog, sent to everyone, a room that is not open; **Buy**: the stock and sold count on the card, only the product on screen, ten buyers for eight items; the Redis store's commands), and of the join action and the endpoints called the way SvelteKit calls them (the HttpOnly cookie, the token by role, a changed cookie, Show now, the card for late viewers, Buy, `/healthz`). No request goes to purpleUMe. `npm run typecheck` runs `svelte-check`.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/).
