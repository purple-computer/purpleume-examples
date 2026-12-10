# React Native: paid video consultations on Android and iOS

The [paid consultation](../paid-consultation/) as a client app, with [`@purpleume/react-native`](https://purpleume.com/docs/react-native-sdk/) and React Navigation. The client picks a slot, pays with Stripe Checkout in the browser, and comes back to the app, which counts down to the consultation and opens **Join** five minutes before the start. The call ends when the slot ends. The consultant publishes slots and joins from the web page of the `paid-consultation` example, whose server this app uses unchanged: it marks a booking paid only from Stripe's webhook, mints tokens only for paid bookings in their time, and closes the room at the end.

The same use case in other stacks: [Next.js](../paid-consultation), [Flutter](../paid-consultation-flutter).

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=paid-consultation&project-name=paid-consultation&repository-name=paid-consultation&env=PURPLEUME_API_SECRET,CONSULTANT_PASSCODE,STRIPE_SECRET_KEY&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%2C%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20consultant%2C%20and%20your%20Stripe%20test%20secret%20key%20(sk_test_...)&envLink=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples%2Ftree%2Fmain%2Fpaid-consultation%23deploy-it&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server and the consultant's page, the `paid-consultation` folder, with an Upstash Redis database for slots and bookings. After the first deployment, add the Stripe webhook as described in [Deploy it](../paid-consultation/README.md#deploy-it). The app is built on your computer.

| File | What it does |
| --- | --- |
| [`App.tsx`](App.tsx) | The three screens in a native stack: open slots, the booking with its countdown, and the call |
| [`src/booking.ts`](src/booking.ts) | Money, times, the countdown by the server's clock, the steps of a booking and the token's refusals in words |
| [`src/api.ts`](src/api.ts) | Calls the server's `/api/slots`, `/api/bookings`, the booking's status and its token |
| [`src/config.ts`](src/config.ts) | The server's address |
| [`android/app/src/main/java/com/paidconsultation/MainActivity.kt`](android/app/src/main/java/com/paidconsultation/MainActivity.kt) | Starts from the first screen after Android ended the app, as React Navigation's screens need |
| [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) | Camera, microphone and network permissions |
| [`ios/PaidConsultation/Info.plist`](ios/PaidConsultation/Info.plist) | Why the app uses the camera and the microphone |
| [`../paid-consultation/`](../paid-consultation/) | The server, Stripe and the consultant's page |

## Run it

You need Node.js 22.11 or later, a purpleUMe account, a Stripe account with the [Stripe CLI](https://docs.stripe.com/stripe-cli), and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture), React Navigation 7 and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go. Everything uses Stripe's test mode: no real card is charged.

1. Start the server of the `paid-consultation` example as its [Run it](../paid-consultation/README.md#run-it) describes, steps 1 to 6: the secrets in `.env.local`, `stripe listen` forwarding the webhook, and `npm run dev`.
2. Open http://localhost:3000/consultant in a browser, sign in with the passcode, and publish a slot that starts in a few minutes.
3. In another terminal, install the app from the `paid-consultation-react-native` folder:

   ```sh
   cd purpleume-examples/paid-consultation-react-native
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

4. In the app, type your name and tap **Book** next to the slot. The browser opens Stripe Checkout: pay with the test card `4242 4242 4242 4242`, any future expiry date and any CVC, then go back to the app. It says "Paid" as soon as the webhook has arrived (`stripe listen` shows it).
5. From five minutes before the start, tap **Join** in the app and **Open**, then **Join**, next to the booking on the consultant's page. At the end of the slot the call ends for both. Use headphones or mute the speakers.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the consultant sees no picture from the client there.

## How it works

1. **Same client, every request.** The server gives the client a random id in a cookie on the first booking and opens a booking only to that cookie. React Native keeps cookies like a browser does, on both platforms (Android's `CookieManager`, iOS's `NSHTTPCookieStorage`), and sends them back with every `fetch` to the same address. The app sends a slot and a name, nothing else.
2. **Booking and payment.** `POST /api/bookings` holds the slot and answers with a Stripe Checkout page, which the app opens in the browser with `Linking.openURL`. The booking becomes paid only when Stripe's webhook `checkout.session.completed` arrives at the server; the app learns it from `GET /api/bookings/<id>?as=client`, which it asks every five seconds while the booking screen is shown.
3. **The countdown.** Each answer carries the server's clock, so the app counts down by the server's time, not the phone's. **Join** appears from five minutes before the start.
4. **Tokens.** `POST /api/bookings/<id>/token?as=client` answers only for a paid booking, from five minutes before the start until the end; the token never outlives the slot. The server decides the room (a new one for each booking) and the identity (`client`). `Room.connect(token, { getToken })` joins with the same route as `getToken`, then the app publishes the camera and the microphone and shows the consultant with `<VideoView>`.
5. **The end.** At the end of the slot the server closes the room with `rooms.close`; the app gets `disconnected` and goes back to the booking screen, which says the consultation has ended.
6. **Moderation.** The token turns moderation on for both. A flagged video is covered in its `VideoView` (React Native cannot blur a view, so the cover is opaque), and the app says it was hidden by moderation. While your account's moderation is paused, the app says that video is not being checked.
7. **Screens.** React Navigation's native stack holds the three screens. The call has no back button or back gesture; **Leave** leaves on purpose.

## Before you go live

The obligations of the [`paid-consultation` example](../paid-consultation/README.md#before-you-go-live) apply here too: sign-in, Stripe live mode, refunds and no-shows, receipts, time zones, closing rooms on time, what happens while moderation is paused, a spending limit and the secrets. For the app:

- **Coming back from Stripe.** Checkout sends the browser back to the booking page of the web app, which cannot open the booking: its cookie is the app's, not the browser's. Point `success_url` and `cancel_url` in [`lib/stripe.ts`](../paid-consultation/lib/stripe.ts) at a page that opens your app, with [Android App Links](https://developer.android.com/training/app-links) and [iOS Universal Links](https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app).
- **Keeping bookings.** The app lists the bookings made since it started. Give clients an account and list their bookings from your server, so that a booking survives a restart of the app or a new phone.
- **App store payment rules.** The App Store lets apps take payment outside in-app purchase for real-time services between two people, such as consultations (App Review Guideline 3.1.3(d)). Read Google Play's Payments policy for your case before you submit.
- **The server address.** Deploy the server and set `SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Plain `http://` to `127.0.0.1` is for development on your computer: Android allows it in debug builds, and iOS through `NSAllowsLocalNetworking`.
- **Release builds** need your own signing key on Android ([Publishing to Google Play](https://reactnative.dev/docs/signed-apk-android)) and your team in Xcode on iOS.
- Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Network request failed` on Android | Run `adb reverse tcp:3000 tcp:3000` again; it is lost when the emulator restarts |
| "No open slots right now" | Publish a slot on the consultant's page, then pull the list down to refresh |
| Always "Waiting for the payment" | The webhook has not arrived. Check that `stripe listen` is running and that `STRIPE_WEBHOOK_SECRET` is the secret it printed |
| The browser shows the booking page with an error after paying | Expected here: go back to the app (see "Coming back from Stripe" above) |
| "The consultation opens five minutes before the start" | Wait for the countdown, or publish a slot that starts sooner |
| `Set STRIPE_SECRET_KEY` or `Set PURPLEUME_API_SECRET` | Add it to `paid-consultation/.env.local` and restart the server |
| `device_permission_denied` | Allow the camera and the microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the server calls (every request carries the cookie; the app sends a slot and a name and asks as the client; the token's refusals) and of the booking's rules (money in the currency's smallest unit, the countdown, the steps of a booking by the server's clock, and the refusals in words). `npm run typecheck` checks the app and the tests.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [moderation](https://purpleume.com/docs/moderation/).
