# Audio rooms in Flutter

Live audio talks for Android and iOS with the [`purpleume`](https://pub.dev/packages/purpleume) Flutter package. A host signs in, opens a talk with a topic and speaks. People see the live talks on the home screen with who is on the stage, type a name and listen. A listener raises a hand, the host invites them onto the stage, and they speak until the host moves them back to the audience. The host can mute a speaker and remove or ban a listener. The server in `server/` makes the talk ids, the sessions and the tokens; the API key secret never reaches the app. Live talks come from the REST API, so nothing is stored but raised hands and invitations.

The same use case in other stacks: [Next.js](../audio-rooms-nextjs), [Nuxt](../audio-rooms-nuxt), [SvelteKit](../audio-rooms-sveltekit).

**On the Pro plan, the free allowance and the beta credit cover about 330 hours of a talk with 20 people a month during the beta** (audio-only rooms), and the free allowance alone about 165 hours after it. Every listener counts as a participant. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=audio-rooms-flutter%2Fserver&project-name=audio-rooms-flutter-server&repository-name=audio-rooms-flutter-server&env=PURPLEUME_API_SECRET,HOST_PASSCODE&envDescription=Your%20purpleUMe%20API%20key%20secret%20(pum_sk_...)%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20host&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, adds an Upstash Redis database for raised hands and invitations, and asks for two values. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile; with one instance there it keeps hands and invitations in memory unless you set the Upstash variables.

| File | What it does |
| --- | --- |
| [`lib/talk_page.dart`](lib/talk_page.dart) | Joins the talk as host, speaker or listener; the stage and the audience; mute, raise hand, join the stage; the host's Invite, To audience, Mute, Remove and Ban |
| [`lib/stage.dart`](lib/stage.dart) | The role from a participant's metadata, the stage and the audience, and what a listener does next (accept an invitation, go back to the audience) |
| [`lib/home_page.dart`](lib/home_page.dart) | The live talks with who is on the stage and how many listen; the host's topic and passcode |
| [`lib/talks_api.dart`](lib/talks_api.dart) | The server's routes, with the session as `Authorization: Bearer` |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: sign-in, talks, listen, token, hands, invite, audience, mute, remove |
| [`server/lib/purpleume.ts`](server/lib/purpleume.ts) | The tokens (`maxResolution: 'audio'`, listeners cannot publish) and the REST API calls: live talks, mute, remove |
| [`server/lib/talks.ts`](server/lib/talks.ts) | Talk ids and stage invitations, signed by the server |
| [`server/lib/kv.ts`](server/lib/kv.ts) | Raised hands and invitations, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Flutter 3.44 or later, Node.js 22.9 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode and an iOS 15 or later simulator.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/audio-rooms-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `HOST_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The Android emulator reaches it as `10.0.2.2:3001`, the iOS Simulator as `127.0.0.1:3001`.
3. In another terminal, start the app from the `audio-rooms-flutter` folder on two emulators or simulators:

   ```sh
   flutter run
   ```

4. On the first, type a topic and the host passcode and tap **Start a talk**. Allow the microphone.
5. On the second, type a name, tap the refresh button and tap **Listen** on the talk. Tap **Raise hand**; on the host's screen a hand appears next to the listener. The host taps **Invite**, the listener taps **Join the stage**, and both speak. Use headphones or mute the speakers.

## How it works

1. **Talk ids without a database.** A talk id is ten random characters and a MAC of them, made with a key derived from your API key secret; the room is `talk-<random part>`. The host's token carries the topic in its metadata, and `GET /api/talks` lists the live talks from the REST API (`rooms.listAll` and `participants.list`), so the home screen needs nothing stored.
2. **Roles in the token.** The server signs three kinds of token with `AccessToken.mint`, all with `maxResolution: 'audio'`: the host and speakers may publish the microphone only; listeners have `publish: false`, so a modified app cannot speak. The role travels in the token's metadata, and every app splits the room into the stage and the audience from it.
3. **Listening.** `POST /api/talks/<id>/listen` with a name makes a random identity and seals it, with the talk, into a session signed by the server. Listeners ask the microphone permission only when they go on the stage.
4. **Raised hands.** The Flutter package has no messages, so a raised hand is a key on the server: the listener's app sets it with `POST /api/talks/<id>/hand`, and the host's app reads `GET /api/talks/<id>/hands` every three seconds. Someone who left takes their hand along.
5. **The stage.** **Invite** lifts any mute of the server and keeps a signed invitation for that listener for two minutes. The listener's app sees it with `GET /api/talks/<id>/me`, and **Join the stage** connects again with it: the token route checks the invitation and gives a speaker token. **To audience** mutes the speaker's microphone with the REST API first, so a modified app cannot keep talking, then the app connects again as a listener.
6. **Moderation by the host.** **Mute** calls `participants.mute` for the microphone: while it holds, the speaker's app shows `The host muted your microphone.` and cannot unmute. **Remove** and **Ban** call `participants.remove`; with ban, the same identity cannot join again while its tokens are valid.
7. **Reconnecting.** The app passes the token request as `getToken`, so the SDK fetches a new token when it reconnects. The request carries the invitation again, and an invitation is valid for two minutes: a speaker who reconnects later comes back as a listener, and the host invites them again.

## Before you go live

- **Your sign-in.** The host passcode stands in for your accounts. With several hosts, give each talk an owner and check it in the host's routes.
- **The server's address.** Deploy `server/`, then build the app with its address:

  ```sh
  flutter build apk --dart-define=SERVER_URL=https://your-server.example.com
  ```

  Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only. Remove `NSAllowsLocalNetworking` from `ios/Runner/Info.plist` before you ship.
- **Background audio.** Speakers who switch to another app keep publishing only as long as the system lets the app run. For talks that go on in the background, add the audio background mode on iOS and a foreground service on Android.
- **Room size.** Every listener is a participant: the Free plan allows 10 per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server` | Check that `npm run dev` is running. On a phone, deploy the server and build the app with `--dart-define=SERVER_URL=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `wrong passcode` | Type the `HOST_PASSCODE` of the server |
| On Vercel, an error about Upstash | Hands and invitations need Upstash Redis there. Add it from the Storage tab, or deploy with the button |
| The talk is not on the home screen | Tap the refresh button. A talk is live while someone is in its room |
| The invitation does not show | The listener's app asks every three seconds; an invitation lasts two minutes |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the stage's rules (roles from metadata, the stage and the audience, what a listener does next) and of the app's requests, and of the server: talk ids and invitations (made-up or expired ones refused), listener tokens without publish, a speaker token only with this listener's invitation, the host's routes refused without the host's session, and the REST calls for mute and remove. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with `flutter analyze` and the server's type check.

More: [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
