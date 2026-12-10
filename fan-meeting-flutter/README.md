# Online meet-and-greet with Flutter: timed 1:1 turns

A Flutter app for Android and iOS with two sides. The talent signs in with the staff passcode, joins one room for the whole event and stays. Fans enter a ticket code and the name the talent will see, wait in a queue, and when a fan's turn comes the server gives them a token for the talent's room. The countdown starts when the fan is really in the room, both phones show it, and when time is up the server removes the fan and calls the next one. purpleUMe checks each fan's video, and blurs or hides what it flags. Built with the [`purpleume`](https://pub.dev/packages/purpleume) package and a small server in [`server/`](server/) on [`@purpleume/server`](https://www.npmjs.com/package/@purpleume/server).

**On the Pro plan, the free allowance and the beta credit cover about 134 hours of turns a month during the beta** (the talent and one fan, the fan's video moderated), and the free allowance alone about 67 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated camera: that many hours of turns. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=fan-meeting-flutter%2Fserver&project-name=fan-meeting-flutter-server&repository-name=fan-meeting-flutter-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20talent%20and%20the%20staff&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, with an Upstash Redis database for the tickets and the queue (on Vercel each request may run in a new instance, so memory does not hold them). The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the server to Railway instead.

| File | What it does |
| --- | --- |
| [`lib/fan_page.dart`](lib/fan_page.dart) | The fan's screens: ticket code and name, the place in the queue, the turn with the talent large and the countdown, thank you |
| [`lib/talent_page.dart`](lib/talent_page.dart) | The talent's screen: the room for the whole event, the fan on their turn with the countdown, the queue, **Pause**, **End this turn now**, and the tickets |
| [`lib/models.dart`](lib/models.dart) | The server's answers, the fan's stage, and the countdown on the server's clock |
| [`lib/api.dart`](lib/api.dart), [`lib/widgets.dart`](lib/widgets.dart) | The calls to the server, the video tile and the countdown widget |
| [`server/lib/meeting.mjs`](server/lib/meeting.mjs) | The event: tickets, the queue, the tokens, and `tick`, which starts each countdown, ends each turn and calls the next fan |
| [`server/lib/routes.mjs`](server/lib/routes.mjs) | The fan's routes (redeem, turn, token) and the staff's (sign in, state, token, tickets, control) |
| [`server/lib/host.mjs`](server/lib/host.mjs) | The staff's sign-in with `HOST_PASSCODE` and a signed session |
| [`server/lib/kv.mjs`](server/lib/kv.mjs) | The store: memory in one process, Upstash Redis when its variables are set |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The routes as Vercel Functions, and as a Node server for your computer and the container |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json), [`ci.sh`](ci.sh) | The server's container and Railway settings, and the checks of the app and the server |

## Run it

You need Flutter 3.44 or later, Node.js 22 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/fan-meeting-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, and a passcode of 12 characters or more as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `fan-meeting-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches the server on your computer as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.

4. On one emulator or simulator, tap **Talent and staff**, enter the passcode and **Start the event**. Open **Tickets** and issue two tickets of 20 seconds each; copy a code.
5. On a second one, tap **I have a ticket**, paste the code and type a name. The fan is called at once, joins, and both screens count down; at zero the fan sees the thank-you screen. Redeem the second ticket the same way to see the next turn. Use headphones or mute the speakers if both run on one computer.

The emulator's camera shows a virtual scene. The iOS Simulator has no camera: the turn still runs there with the microphone. Without Upstash, the tickets and the queue live in the memory of the server and are lost on restart.

### The server on Vercel or Railway

The Vercel button above creates a project from `fan-meeting-flutter/server`, asks for the two values and adds Upstash Redis; the routes answer on `https://<project>.vercel.app/api/...`. On Railway, create a service from this repository with the root directory `fan-meeting-flutter/server`; [`server/railway.json`](server/railway.json) builds the [`Dockerfile`](server/Dockerfile) and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables, run one instance (or add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`), and give it a public domain. Then build the app with its address:

```sh
flutter run --dart-define=MEET_SERVER=https://your-server.example.com
```

## How it works

1. **Tickets.** The staff issue tickets with a turn length on the **Tickets** screen; each has a public id and a secret code (a random UUID). `POST /api/redeem` puts the ticket in the queue under the fan's name. The app keeps the code and sends it as `Authorization: Bearer` from then on; the server looks it up, so the code is not a token.
2. **One room for the event.** The talent signs in with `HOST_PASSCODE` (`POST /api/host` answers with a signed session) and joins the event's room (`MEET_ROOM`, `fan-meeting` by default) once, with the identity `talent`. The camera and microphone are published once for the whole event.
3. **The clock is the server's, moved by the polls.** The fan's app asks `GET /api/turn` and the talent's app asks `GET /api/host/state` every two seconds, and each request runs `tick` under a short lock. Nothing has to wake the server up, so it runs on Vercel functions as well as on one Node process.
4. **Your turn.** `tick` calls the first fan in the queue. Only then does `POST /api/token` answer for that ticket: a token with the identity `fan-<ticket id>`, the ticket's name, a ttl of 60 seconds to join, the camera and the microphone, and `moderation: true`. The fan's app asks for the camera and microphone permissions at that moment, not before.
5. **The countdown starts in the room.** While a fan is called, `tick` asks `participants.list` (at most every two seconds) whether that identity is in the room. When it is, the turn gets its end time, and both apps read it with their next poll. Each app counts down on the server's clock (`ServerClock` keeps the difference between the phone's clock and the server's `now`), so both show the same number. A fan who does not join within 45 seconds keeps the ticket and can queue again.
6. **Time up.** When the end time passes, `tick` marks the ticket used and calls `participants.remove` with `ban: true`: the fan leaves the room, and their token cannot bring them back. The fan's app gets `Disconnected` and shows the thank-you screen. The staff can also **End this turn now** or pause the queue.

## Before you go live

- **Your checkout.** Replace the **Tickets** screen with your own checkout, and store each ticket with the buyer's account, so a removed fan's identity comes from the ticket and not from anything they type.
- **Sign-in.** The passcode stands in for the talent's and the staff's accounts. Give them real accounts in your sign-in.
- **Lost connections.** The SDK reconnects by itself; this sample keeps the original end time. Decide whether your rule gives back the lost seconds.
- **Moderation.** Fan videos are moderated whatever the project's default is. Set the action of each category (`blur` or `block`) in the project's [moderation settings](https://purpleume.com/docs/moderation/); `block` stops a flagged video before it reaches the talent.
- **Waiting fans.** Fans may wait a long time and switch to another app. Send a push notification when a fan is near the front; while the app is in the background the poll stops.
- **Rate limits.** Add your platform's rate limiting in front of `/api/redeem`, so nobody can try codes quickly, and set a spending limit in the dashboard.
- **Release builds** need your signing key on Android and your team on iOS. Plain `http://` to your computer works in debug builds only; remove `NSAllowsLocalNetworking` from `Info.plist` before you ship.
- **The secret.** It stays in the server's environment. Never put it in the app or in a `--dart-define`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Start the server with `npm run dev`. On a phone, build with `--dart-define=MEET_SERVER=https://...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the project's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Set `HOST_PASSCODE` in `server/.env` or the project's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add Upstash Redis under Storage, or set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` |
| `This ticket is not valid.` after a restart | Without Upstash the tickets were in memory; issue new ones |
| Nobody is called | The queue is paused, or no app is open: the polls move the event on |
| The countdown does not start | The fan has not joined the room yet (camera refused, or still connecting); after 45 seconds the next fan is called |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the app (the countdown on the server's clock with a phone whose clock is off, the fan's stage for each ticket status, the ticket code and the staff session sent as Bearer tokens) and of the server with a stand-in for the REST client (the staff's sign-in and routes, issuing tickets, redeeming, no token before the turn and the fan's token at it with moderation on, the countdown starting only when the fan is in the room, removal with a ban when time is up and the next fan called, the no-show who keeps the ticket, pause and **End this turn now**). No request goes to purpleUMe.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [moderation](https://purpleume.com/docs/moderation/).
