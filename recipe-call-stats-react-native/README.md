# Collect RTT, packet loss and bitrates in React Native

A React Native call that reads `room.getStats()` every two seconds: round trip, packet loss, bitrates up and down and the network path. A panel under the video shows the last sample, with the round trip and the loss in red past 300 ms and 3 %. The app folds every sample into a summary on the device, and when the call ends it sends one compact record to your backend, the row of a call-quality dashboard. The app uses [`@purpleume/react-native`](https://www.npmjs.com/package/@purpleume/react-native); a small Node.js server in `server/` hands out connection tokens and receives the records.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-call-stats-react-native%2Fserver&project-name=recipe-call-stats-react-native&repository-name=recipe-call-stats-react-native&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`src/stats.ts`](src/stats.ts) | `formatSample()` for the panel (units, dashes, thresholds) and `CallSummary`, which folds the samples into one `CallRecord` |
| [`App.tsx`](App.tsx) | Joins the room, samples `getStats()` every two seconds, draws the panel, and sends the record on `disconnected` |
| [`src/tokenClient.ts`](src/tokenClient.ts) | Asks the token server for a token (and again when the SDK reconnects), and posts the record with the seat |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode, the room and the name, and signs the token with `@purpleume/server` |
| [`server/lib/callStats.js`](server/lib/callStats.js) | `POST /api/call-stats`: checks the passcode and the seat, keeps only known fields in range, and stores one row (here a JSON log line) |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server with `GET /healthz` (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Node.js 22.11 or later, a purpleUMe account and a [React Native development environment](https://reactnative.dev/docs/set-up-your-environment): Android Studio with an emulator for Android; a Mac with Xcode and CocoaPods for iOS. The app uses React Native 0.88 (the New Architecture) and [`react-native-webrtc`](https://github.com/react-native-webrtc/react-native-webrtc) 155.0.1, a native module, so it runs in a build of its own, not in Expo Go.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-call-stats-react-native/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, install the app from the `recipe-call-stats-react-native` folder and start it:

   ```sh
   npm install
   npm run android
   ```

   For iOS, install the pods once, then start the app:

   ```sh
   (cd ios && bundle install && bundle exec pod install)
   npm run ios
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; [`src/config.ts`](src/config.ts) picks the right one.

4. Enter the passcode and tap **Join**. To have someone to call, run the app on a second emulator or phone with the same room. Use headphones or mute the speakers. Tap **Leave**: the server's terminal prints the call's record.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-call-stats-react-native/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token for that room, a new identity and the name, locally with `@purpleume/server`. The answer carries a "seat" (the identity and an HMAC of it); the app sends it back when the SDK asks for a fresh token, and with the record at the end.
2. **One sample every two seconds.** While `room.state` is `connected`, a timer calls `room.getStats()`. It returns `rttMs`, `packetLoss` (0 to 1, the worse of sending and receiving), `bitrateUp` and `bitrateDown` in bits per second, `connectionType` (`udp`, `tcp` or `relay`) and a `timestamp`. The SDK has already turned the counters into rates, so the app only formats them. `rttMs` and `packetLoss` are `null` until measured and show a dash. Ticks are skipped while the SDK reconnects.
3. **The summary on the device.** `CallSummary.add()` keeps sums, counts and maxima, in constant memory however long the call. `record()` gives the duration, the number of samples, the average and worst round trip and loss, the average kbps up and down, and how many samples went over each path.
4. **One record per call.** On `disconnected` (**Leave**, or the end of the room), the app posts `{ room, seat, record }` to `/api/call-stats`. The server checks the passcode and that the seat was made for that room, takes the identity from the seat, keeps only the known fields within their ranges, and stores one row. Here the row is a JSON line in the log; store it in your database or analytics instead.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room and with which identity.
- **The server address.** Deploy `server/` (the button above, or Railway) and set `TOKEN_SERVER` in [`src/config.ts`](src/config.ts) to its `https://` address. Put the address there, never the API key secret or the passcode. Plain `http://` to your computer works because Android allows it in debug builds and `NSAllowsLocalNetworking` allows it on iOS; remove `NSAllowsLocalNetworking` before you ship.
- **Calls that end abruptly.** When the app is killed or the phone loses power, `disconnected` never runs and no record is sent. Keep the summary in storage during the call and send it on the next start if you need every call.
- **Records are user data.** A record holds the room and the identity. Treat it like other usage data of your users.
- **Reading the numbers.** Loss on a weak uplink, a high round trip behind a VPN, or `relay` on a network that blocks UDP each point somewhere different; when the user's own network looks at fault, send them to the [network test](https://purpleume.com/network-test/).
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

Keep `ACCESS_NETWORK_STATE` in `AndroidManifest.xml`: WebRTC reads the network state when a call starts, and the app stops without it.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, set `TOKEN_SERVER` in `src/config.ts` to the deployed address |
| `Token server: wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `-` for round trip and loss | The first measurement takes a second or two after joining |
| Path shows `relay` | The network blocks direct UDP and media goes through a relay; expect a higher round trip |
| `Stats not sent: Token server: that seat is not for this room` | The record went with a seat of another room; the app sends the one it was given for this room |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| Android asks to find nearby devices | The development build looks for the Metro bundler on your network. Allow it |
| `Filename longer than 260 characters` when building on Windows | Clone into a short folder such as `C:\src`, or map this folder to a drive letter with `subst` and build from there |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
(cd server && npm install && npm test)
```

runs the tests of the stats logic (formatting, the dash for values not measured yet, the thresholds, the summary of a call and of no samples), of the app's requests (the passcode in a header, the seat for a fresh token and for the record, the errors), and of the token server and `/api/call-stats` (the passcode, the seat of the right room, the ranges of the record). No request goes to purpleUMe. `npm run typecheck` checks the app and the tests; `ci.sh` runs all of them.

More: [documentation](https://purpleume.com/docs/), [React Native SDK](https://purpleume.com/docs/react-native-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
