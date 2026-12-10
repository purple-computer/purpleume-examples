# React Native: live shopping on Android and iOS

The [live shopping](../live-commerce/) show as a phone app. With the host passcode you go live from the phone's camera and tap a product in your strip to put its card, with the price and the stock left, on every viewer's screen. Viewers comment, the host pins a comment, and **Buy** opens a checkout sheet over the video while the stream keeps playing. The app talks to the server of the `live-commerce` example, unchanged: the catalog, the stock, the orders and the tokens stay there, so phones and browsers on that server's page are in the same show, whichever side hosts.

**On the Pro plan, the free allowance and the beta credit cover about 55 hours of shows a month during the beta** (the host and 24 viewers, the Pro plan's room size, 720p, video not moderated), and the free allowance alone about 27 hours after it. Every viewer is a participant and counts toward the room size: 10 on the Free plan, 25 on Pro and 100 on Business. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=live-commerce&project-name=live-commerce&repository-name=live-commerce&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server, the `live-commerce` folder, with an Upstash Redis database for the card on screen, the stock and the orders. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | Join with a name (and the host passcode to host), then the show: the host's camera, the card, comments, the checkout sheet, the host's product strip and **Pin**, with `@purpleume/react-native` |
| [`src/show.ts`](src/show.ts) | The rules for room messages: cards only from the server, comments, pins only from the host; prices and the stock line |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/join`, `/api/token`, `/api/show` and `/api/buy` |
| [`src/catalog.ts`](src/catalog.ts) | The ids and names of the server's products, for the host's strip |
| [`src/words.ts`](src/words.ts) | What the app says about errors and the end of the show |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/LiveCommerce/Info.plist`](ios/LiveCommerce/Info.plist) | Why the app uses the camera and the microphone when you host |
| [`../live-commerce/`](../live-commerce/) | The server: sign-in, tokens, the cards sent with `rooms.sendMessage`, stock and orders, and the page for browsers |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server of the `live-commerce` example:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/live-commerce
   npm install
   cp .env.example .env.local
   ```

   Put the secret in `.env.local` as `PURPLEUME_API_SECRET`, choose a `HOST_PASSCODE` of at least 12 characters, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `live-commerce-react-native` folder:

   ```sh
   cd purpleume-examples/live-commerce-react-native
   npm install
   ```

   Android emulator: forward the emulator's port 3000 to your computer, then build and start the app.

   ```sh
   adb reverse tcp:3000 tcp:3000
   npm run android
   ```

   iOS Simulator: install the pods once, then build and start the app. The simulator reaches your computer directly.

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

4. In the app, enter a name and the host passcode and tap **Go live**. Open http://localhost:3000 in a browser on the same computer and join with a name and no passcode: you watch the phone's camera.
5. In the app, tap a product in the strip under the video: the card appears in the browser. In the browser, write a comment; in the app, tap **Pin** next to it. Then buy from the browser: the card shows one fewer left on both screens.

The other way round: host from the browser and watch in the app, where **Buy** opens the sheet over the video. The emulator's camera shows a virtual scene. The iOS Simulator has no camera: host from the emulator, a phone or the browser. Use headphones or mute the speakers.

## How it works

1. **Same visitor, every request.** `POST /api/join` takes a name and, for the host, the passcode, and keeps the role in a signed, HTTP-only cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address, so the role and the name always come from the server.
2. **Tokens.** `POST /api/token` mints a token for the room `SHOW_ROOM`. The host gets `sources: ['camera', 'microphone']`; viewers get `publish: false` with the `message` grant, so they comment but never appear on camera. `Room.connect(token, { getToken, messages: true })` joins; `getToken` calls the same route when the SDK has to reconnect.
3. **Permissions where they are needed.** Only the host is asked for the camera and the microphone (Android at run time; iOS when the camera starts). The host's camera is sent in several layers (simulcast), so a viewer on a weak connection gets a smaller one.
4. **The card comes from the server.** Tapping a product posts its id to `/api/show`. The server checks that you are the host, builds the card from its own catalog and stock, and sends it with `rooms.sendMessage` on the topic `product`. Messages from your server arrive without `from`, and the app accepts a card only then ([`src/show.ts`](src/show.ts)), so a viewer cannot put a made-up card on other screens. A viewer who joins late reads the card on screen from `GET /api/show`.
5. **Comments and the pin.** Comments are `room.sendMessage(text, { topic: 'comment' })` to everyone. **Pin** is a message on the topic `pin` from the host; the app shows it only when `from.identity` is the host's, which purpleUMe fills in.
6. **Buy.** A `Modal` slides up over the video, so the stream keeps playing. **Place order** posts to `/api/buy`, which accepts only the product on screen and takes one from the stock under a short lock; the new count reaches every card as a `product` message.

## Before you go live

The points of the [`live-commerce` example](../live-commerce/README.md#before-you-go-live) apply here too: your checkout in `/api/buy`, your catalog, accounts for hosts, comments, the room size and a spending limit. For the app:

- **The server address.** Deploy the server (the button above, or Render with its `render.yaml`) and set `SERVER` in [`App.tsx`](App.tsx) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and `NSAllowsLocalNetworking` on iOS.
- **Cookies on the deployed server.** In production the server sets its cookie with `Secure`, so it is sent over `https://` only, which is what the app uses then.
- **Payments in the app.** The app stores have rules for selling inside an app: physical goods usually go through your own checkout (a web page or your payment provider's SDK), digital goods through in-app purchases. Start that checkout from **Place order**, and count the sale from the payment's webhook on the server.
- **The catalog in the app.** [`src/catalog.ts`](src/catalog.ts) only lists ids and names for the host's strip. Serve it from your server when your catalog changes often; the price never comes from the app.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the show server` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `live-commerce/.env.local` and restart the server |
| `wrong host passcode` | Check `HOST_PASSCODE`; it must be at least 12 characters, or nobody can host |
| `join first` | The cookie expired or the app was reinstalled. Join again |
| The card does not appear | Show the product while the viewer is in the room, or join again: the card on screen is read from the server |
| `this product is not on the show any more` | The host showed another product; buy from the card on screen |
| `The show is full for the plan of the account that runs it.` | The room reached your plan's size |
| `Allow the camera and the microphone` | Allow both for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie, the host sends a product id and never a price, the role is the server's, sold out), of the message rules (cards only without `from`, comments cut to 200 characters, pins only from the host, the last 50 comments), of prices in the currency's smallest unit, and of the messages the app shows. `npm run typecheck` checks the app and the tests. [`ci.sh`](ci.sh) runs both after `npm ci`.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [messages](https://purpleume.com/docs/messages/), [simulcast](https://purpleume.com/docs/simulcast/).
