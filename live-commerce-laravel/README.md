# Live shopping in Laravel

The [live-commerce](../live-commerce/) example written as a Laravel application. A host goes live from the browser and presents products. Pressing **Show now** in the studio puts that product's card, with its price and the stock left, on every viewer's screen. Viewers comment, the host pins a comment, and **Buy** opens a checkout sheet over the video while the stream keeps playing. A controller mints tokens and sends the cards with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk); the page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), bundled by Vite.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours of shows a month during the beta** (the host and 24 viewers, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 hours after it. Every viewer is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php) | The endpoints the page calls |
| [`app/Http/Controllers/ShowController.php`](app/Http/Controllers/ShowController.php) | Joining (your name, and the host passcode for the host), the token by role, **Show now** (the card sent with `$client->rooms->sendMessage` on the topic `product`) and **Buy** |
| [`app/Services/Shop.php`](app/Services/Shop.php), [`app/Services/Products.php`](app/Services/Products.php) | Today's products, the card on screen, stock and orders in Laravel's cache, with a cache lock around each order |
| [`app/Services/Visitors.php`](app/Services/Visitors.php) | The visitor's name and role in a signed cookie, and the host passcode check |
| [`resources/views/show.blade.php`](resources/views/show.blade.php), [`resources/js/show.js`](resources/js/show.js) | The page: the studio and the watch page, comments (`room.sendMessage` on `comment`), the pinned comment and the checkout sheet |
| [`resources/js/format.js`](resources/js/format.js) | Which messages the page trusts, prices and the stock line |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-commerce-laravel
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose a `HOST_PASSCODE` of at least 12 characters. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer (or `CACHE_STORE=file` in `.env` for one process):

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

4. Open http://localhost:8000, enter a name and the host passcode, and join: you are live. In a private window (or another browser), join with a name and no passcode: you watch.
5. In the studio, press **Show now** next to a product. The card appears under the viewer's video. As the viewer, write a comment, then press **Buy** and **Place order (demo)**: the card shows one fewer left and one more sold, on every screen. As the host, press **Pin** next to a comment.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no `APP_KEY`: the visitor is a signed cookie, and the show lives in Laravel's cache.

## How it works

1. **Two roles.** `POST /api/join` puts the name and the role in a signed, HTTP-only, `SameSite=Lax` cookie: `host` with the right passcode, `viewer` without one. Wrong passcodes are counted with Laravel's `RateLimiter`, ten per address in ten minutes.
2. **The token.** `POST /api/token` reads the cookie and mints a token for the room `SHOW_ROOM` with `$tokens->mint(...)`. The host gets `new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true)`; viewers get `publish: false` with the `message` grant. The identity starts with the role (`host-...`, `viewer-...`).
3. **The card comes from the server.** **Show now** posts the product id to `POST /api/show`. The controller checks that the cookie is the host's, builds the card from `Products` and the stock in the cache, and sends it with `$client->rooms->sendMessage($room, ['topic' => 'product', 'payload' => ...])`. The host's browser never sends a price.
4. **Only the server's cards count.** Messages sent through the REST API arrive without `from`. The page accepts `product` only without `from`, so a viewer cannot put a fake card on other screens.
5. **Late viewers.** A viewer who joins after **Show now** reads the card on screen from `GET /api/show`.
6. **Comments and the pin.** Comments are `room.sendMessage(text, { topic: 'comment' })` to everyone. **Pin** is a message on the topic `pin` from the host's page; viewers show it only when `from.identity` is the host's, which purpleUMe fills in. A message sent right after joining can be refused with `not_connected` while the message channel opens, so the page tries again a few times.
7. **Buy.** The sheet opens over the video, so the stream keeps playing. **Place order** posts to `POST /api/buy`, which accepts only the product on screen, takes one from the stock under `Cache::lock` (eight items, eight orders, however many press at once), and sends the updated card on `product`.
8. **Simulcast.** The host's camera is sent in several layers; a viewer on a phone receives a smaller one, a viewer on a fast connection the full one, without any code here.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the page with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `live-commerce-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `live-commerce-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables. Give it a public domain.

## Before you go live

- **Checkout.** The order here is a demo and takes no payment. In `ShowController::buy`, create the checkout instead (for example a Stripe Checkout Session with the product's price from your database), and run the part after `order()`, the stock and the card update, from the payment's webhook once it is paid. Verify that webhook's signature on the raw body.
- **Room size.** Every viewer is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. The next viewer is refused with `limit_exceeded`.
- **Your catalog.** Replace `Products` with your products (an Eloquent model, for example) and keep reading the price and stock on the server.
- **The host passcode.** Give your hosts accounts in your sign-in instead (one of Laravel's starter kits, for example), and keep the passcode long.
- **Comments.** They are not stored and not filtered. Add your own word filter, and keep them in your database if you need a record.
- **Redis.** Keep `CACHE_STORE=redis`. The lock of the `file` store is not shared between servers, and the `array` store forgets everything after each request.
- **Proxies.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` and `X-Forwarded-Proto` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead.
- **Spending limit.** Set a spending limit in the dashboard.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `wrong host passcode` | Type the value of `HOST_PASSCODE` |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, set `REDIS_URL`, or `CACHE_STORE=file` for one process |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| The card does not appear | Press **Show now** while the viewer is in the room, or reload: the card on screen is read from the server |
| `this product is not on the show any more` | The host showed another product; buy from the card on screen |
| `limit_exceeded` (`room_participants`) when joining | The room reached your plan's size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
npm install
npm test
```

`php artisan test` runs the tests of the token route (grants by role, no session or a forged one, the host passcode, its minimum length and its rate limit), of **Show now** with a stand-in for the REST API (host only, the card from the catalog, sent to everyone, a room that is not open yet), and of **Buy** (the stock and sold count on the card, only the product on screen, ten orders for eight items), with the cache in memory. `npm test` checks which messages the page trusts, the prices and the stock line. They need neither Redis nor a purpleUMe account.

More: [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/).
