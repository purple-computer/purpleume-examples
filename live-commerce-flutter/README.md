# Live shopping with Flutter

A Flutter app for Android and iOS where a host goes live from the phone and presents products. Tapping a product in the host's strip puts its card, with the price and the stock left, under every viewer's video. Viewers comment, the host pins a comment, and **Buy** opens a checkout sheet over the video while the stream keeps playing. The [`purpleume`](https://pub.dev/packages/purpleume) package carries the video and audio; the card, the comments and the stock live on a small server in [`server/`](server/), which the app asks every two seconds.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours of shows a month during the beta** (the host and 24 viewers, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 hours after it. Every viewer is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-commerce-flutter%2Fserver&project-name=live-commerce-flutter-server&repository-name=live-commerce-flutter-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, with an Upstash Redis database for the card, the comments and the stock. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the server to Railway instead.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | The join screen: your name, and the host passcode if you host |
| [`lib/show_page.dart`](lib/show_page.dart) | The show: joins the room, the host's camera, the product card that slides in, comments, the checkout sheet, the host's product strip, **Pin** and **End show** |
| [`lib/show_controller.dart`](lib/show_controller.dart) | A `ChangeNotifier` that asks the server for the feed every two seconds and keeps the card, the pin and the comments |
| [`lib/api.dart`](lib/api.dart), [`lib/models.dart`](lib/models.dart) | The calls to the server, its answers, and prices for people |
| [`server/lib/routes.mjs`](server/lib/routes.mjs) | The routes: join, the token (camera and microphone for the host, `publish: false` for viewers), feed, Show now, comment, pin, buy, end |
| [`server/lib/shop.mjs`](server/lib/shop.mjs) | Today's products, the card on screen, comments, the pin, stock and orders |
| [`server/lib/session.mjs`](server/lib/session.mjs) | The signed session the app sends as `Authorization: Bearer` |
| [`server/lib/kv.mjs`](server/lib/kv.mjs) | The store: memory in one process, Upstash Redis when its variables are set |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The routes as Vercel Functions, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The server's container and Railway settings, and the checks of the app and the server |

## Run it

You need Flutter 3.44 or later, Node.js 22 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-commerce-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `live-commerce-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the server on your computer as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.

4. On one emulator or simulator, enter a name and the host passcode and join: you are live. On a second one, join with a name and no passcode: you watch.
5. As the host, tap a product in the strip under the video. Within two seconds the card slides in on the viewer's screen. As the viewer, write a comment, then tap **Buy** and **Place order (demo)**: the card shows one fewer left and one more sold on both screens. As the host, tap **Pin** next to a comment, and finally **End show**: the viewer sees the products of the show.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: hosting there shows **Camera off**, so host from the emulator or a phone. Use headphones or mute the speakers if both run on one computer. Without Upstash, the show lives in the memory of the server and starts again when it restarts.

### The server on Vercel or Railway

The Vercel button above creates a project from `live-commerce-flutter/server`, asks for the two values and adds Upstash Redis; the routes answer on `https://<project>.vercel.app/api/...`. On Railway, create a service from this repository with the root directory `live-commerce-flutter/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables, run one instance (or add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`), and give it a public domain. Then build the app with its address:

```sh
flutter run --dart-define=SHOW_SERVER=https://your-server.example.com
```

## How it works

1. **Two roles.** `POST /api/join` takes a name and, for the host, the passcode, and answers with a session signed by the server. The app sends it as `Authorization: Bearer` on every request after that, so the role and the name always come from the server.
2. **Tokens.** `POST /api/token` mints a token for the room `SHOW_ROOM` with `@purpleume/server`, locally. The host gets `sources: ['camera', 'microphone']`; viewers get `publish: false`. The identity starts with the role (`host-...`, `viewer-...`). The app passes the same call as `getToken`, so the SDK gets a fresh token when it reconnects.
3. **Permissions where they are needed.** Only the host is asked for the camera and the microphone, with `permission_handler` on Android; iOS asks when the camera starts. Viewers are never asked. The host's camera is sent in several layers (simulcast), so a viewer on a weak connection gets a smaller one.
4. **Everything else through the server.** The Flutter SDK carries audio and video. The card on screen, the comments, the pin and the end of the show are kept by the server and read with `GET /api/feed?after=<last comment>` every two seconds by `ShowController`, a `ChangeNotifier` the widgets listen to. A viewer who joins late gets the card with the first answer. **Show now**, comments and **Pin** are `POST` requests; the server checks the role, and builds the card from its own catalog, so the host's phone never sends a price.
5. **Buy.** The sheet opens over the video, so the stream keeps playing. **Place order** posts to `/api/buy`, which accepts only the product on screen and takes one from the stock under a short lock (eight trays, eight orders, however many tap at once). The new stock is on every card with the next poll.
6. **End show.** The host's **End show** marks the show as ended and closes the room with `rooms.close`. Every viewer is disconnected with `room_closed`, the app reads the feed once more and shows the products of the show. The host's next token starts a new show in the same room.

## Before you go live

- **Checkout.** The order here is a demo and takes no payment. In `/api/buy`, start your checkout instead (your store's cart, or in-app purchases where the app stores require them), keep the show id that the order already carries for attribution, and count the sale from the payment's webhook once it is paid.
- **Sign-in.** The host passcode stands in for your sign-in. Give your hosts accounts and decide on the server who may host which show.
- **Room size.** Every viewer is a participant: 10 per room on the Free plan, 25 on Pro, 100 on Business. The next viewer is refused with `limit_exceeded`.
- **Polling.** Two seconds suits a few hundred viewers on Redis. For more, or for comments that appear at once, put a WebSocket or server-sent events service next to this server and keep the same routes for writing.
- **Comments.** They are not filtered and only the last 50 are kept. Add your own word filter, and store them in your database if you need a record.
- **Release builds** need your signing key on Android and your team on iOS. Plain `http://` to your computer works in debug builds only (`network_security_config.xml`, and `NSAllowsLocalNetworking` in `Info.plist`); remove `NSAllowsLocalNetworking` before you ship.
- **Spending limit.** Set one in the dashboard.
- **The secret.** It stays in the server's environment. Never put it in the app or in a `--dart-define`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the show server` | Start the server with `npm run dev`. On a phone, build with `--dart-define=SHOW_SERVER=https://...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the project's environment variables |
| `wrong host passcode` | Check `HOST_PASSCODE`; it must be at least 12 characters, or nobody can host |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `this product is not on the show any more` | The host showed another product; buy from the card on screen |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `limit_exceeded` when joining | The room reached your plan's size |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| The Android build cannot find `com.purpleume:rtc` | Keep the `https://purpleume.com/maven` repository in `android/build.gradle.kts` |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the app (prices, the session sent as a Bearer token, the server's errors, the feed that never skips a comment, the end of the show) and of the server (the host passcode and its minimum length, wrong passcodes per address, the grants by role, forged sessions, Show now, comments and the pin, ten buyers for eight trays, End show closing the room). No request goes to purpleUMe.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [simulcast](https://purpleume.com/docs/simulcast/).
