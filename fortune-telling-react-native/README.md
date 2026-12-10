# React Native: pay-per-minute video readings on Android and iOS

The [pay-per-minute readings](../fortune-telling/) as a client app, with [`@purpleume/react-native`](https://purpleume.com/docs/react-native-sdk/) and React Navigation. The client chooses the longest the reading may last, puts a hold for that amount on their card with Stripe Checkout in the browser, comes back to the app and joins the reader. While the two talk, the app shows the minutes counted so far; after the reading it says what was charged. The reader works from the web page of the `fortune-telling` example, whose server this app uses unchanged: it counts the seconds the two were in the call together from purpleUMe's `participant.joined` and `participant.left` webhooks, charges only the minutes used and releases the rest of the hold.

The same use case in other stacks: [Next.js](../fortune-telling), [Flutter](../fortune-telling-flutter).

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fortune-telling&project-name=fortune-telling&repository-name=fortune-telling&env=PURPLEUME_API_SECRET,CONSULTANT_PASSCODE,STRIPE_SECRET_KEY,PRICE_PER_MINUTE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20reader%2C%20your%20Stripe%20test%20secret%20key%20(sk_test_...)%20and%20the%20price%20of%20a%20minute%20in%20cents&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Ffortune-telling%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server and the reader's page, the `fortune-telling` folder, with an Upstash Redis database for readings. After the first deployment, add the two webhooks as described in [Deploy it](../fortune-telling/README.md#deploy-it). The app is built on your computer. The `fortune-telling` folder also has a [`render.yaml`](../fortune-telling/render.yaml) for Render.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The three screens in a native stack: the start with the price and the minutes, the reading's status, and the call with the minutes so far |
| [`src/reading.ts`](src/reading.ts) | Money, the hold, the clock of time together, the steps of a reading and what was charged, in words |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/status`, `/api/readings`, the reading's status, its token and its end |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`android/app/src/main/java/com/fortunetelling/MainActivity.kt`](android/app/src/main/java/com/fortunetelling/MainActivity.kt) | Starts from the first screen after Android ended the app, as React Navigation's screens need |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/FortuneTelling/Info.plist`](ios/FortuneTelling/Info.plist) | Why the app uses the camera and the microphone |
| [`../fortune-telling/`](../fortune-telling/) | The server, the billing, Stripe, the webhooks and the reader's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, a Stripe account with the [Stripe CLI](https://docs.stripe.com/stripe-cli), a tunnel for purpleUMe's webhook, and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture), React Navigation 7 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go. Everything uses Stripe's test mode: no real card is charged.

1. Start the server of the `fortune-telling` example as its [Run it](../fortune-telling/README.md#run-it) describes, steps 1 to 7: the secrets in `.env.local`, the tunnel and purpleUMe's webhook, `stripe listen`, and `npm run dev`.
2. Open http://localhost:3000/reader in a browser, sign in with the passcode, and tick "Available for new readings". Keep the page open.
3. In another terminal, install the app from the `fortune-telling-react-native` folder:

   ```sh
   cd purpleume-examples/fortune-telling-react-native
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

4. In the app, type your name, choose 10 minutes and tap **Continue to payment**. The browser opens Stripe Checkout: pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC, then go back to the app. It offers **Join the reading** as soon as Stripe's webhook has arrived.
5. Tap **Join the reading**, and on the reader's page **Open** next to the client. The minutes count while you are both in the call. Tap **End the reading**; a few seconds later the app shows what was charged. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the reader sees no picture from the client there.

## How it works

1. **Same client, every request.** The server gives the client a random id in a cookie on the first reading and opens a reading only to that cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address. The app sends a name and a number of minutes; the server decides the price.
2. **The hold.** `POST /api/readings` creates a Stripe Checkout Session with `capture_method: manual` for the chosen minutes, which the app opens in the browser with `Linking.openURL`. The reading can start only when Stripe's webhook says the whole amount is held; the app learns it from `GET /api/readings/<id>?as=client`, which it asks every three seconds while the status screen is shown.
3. **Tokens.** `POST /api/readings/<id>/token?as=client` answers only for a reading that is paid for and has not ended. The server decides the room (`reading-<id>`) and the identity (`client`). `Room.connect(token, { getToken })` joins with the same route as `getToken`, then the app publishes the camera and the microphone and shows the reader with `<VideoView>`.
4. **The minutes.** The server counts the seconds during which the reader and the client were both in the room, from the webhooks; the first 30 seconds are free, then every started minute counts, never more than the minutes bought. The call screen asks the reading's status every five seconds and shows the time together and the minutes so far.
5. **The end.** **End the reading** calls `/api/readings/<id>/end?as=client`; the server closes the room, which disconnects both, and charges the minutes once the last webhooks are in. The status screen shows the amount charged, or that nothing was charged.
6. **Moderation.** The token turns moderation on for both. A flagged video is covered in its `VideoView` (React Native cannot blur a view, so the cover is opaque), and the app says it was hidden by moderation.
7. **Screens.** React Navigation's native stack holds the three screens. The call has no back button or back gesture; **End the reading** ends it on purpose.

## Before you go live

The obligations of the [`fortune-telling` example](../fortune-telling/README.md#before-you-go-live) apply here too: sign-in, Stripe live mode, holds, your terms, late webhooks, the minimum charge, receipts, readings and the law, what happens while moderation is paused, a spending limit and the secrets. For the app:

- **Coming back from Stripe.** Checkout sends the browser back to the reading page of the web app, which cannot open the reading: its cookie is the app's, not the browser's. Point `success_url` and `cancel_url` in [`lib/stripe.ts`](../fortune-telling/lib/stripe.ts) at a page that opens your app, with [Android App Links](https://developer.android.com/training/app-links) and [iOS Universal Links](https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app).
- **Keeping readings.** The app keeps the reading it started while it runs. Give clients an account and list their readings from your server, so that a reading survives a restart of the app.
- **App store payment rules.** The App Store lets apps take payment outside in-app purchase for real-time services between two people (App Review Guideline 3.1.3(d)). Read Google Play's Payments policy for your case before you submit.
- **The server address.** Deploy the server and set `SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and iOS through `NSAllowsLocalNetworking`.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| "The reader is not available right now." | Tick "Available for new readings" on the reader's page and keep it open |
| Always "Waiting for the payment" | Stripe's webhook has not arrived. Check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed |
| The browser shows the reading page with an error after paying | Expected here: go back to the app (see "Coming back from Stripe" above) |
| The minutes stay at 0 | purpleUMe's webhook does not reach the server: check the tunnel and `PURPLEUME_WEBHOOK_SECRET` |
| `Set STRIPE_SECRET_KEY` or `Set PURPLEUME_API_SECRET` | Add it to `fortune-telling/.env.local` and restart the server |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie; the app sends a name and minutes and asks as the client; errors) and of the reading's rules (money and the hold, the clock of time together, the steps of a reading and what was charged, in words). The billing itself is tested in the `fortune-telling` example. `npm run typecheck` checks the app and the tests.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [webhooks](https://purpleume.com/docs/webhooks/).
