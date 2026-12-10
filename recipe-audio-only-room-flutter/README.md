# An audio-only voice room in Flutter

A Flutter voice room: a list of members with who has the microphone on and who is muted, a **Mute** button and **Leave**. The token server signs every token with `maxResolution: 'audio'` and the microphone as the only source, so the room carries sound only and its minutes are billed at the audio rate. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package and asks for the microphone permission only.

**On the Pro plan, the free allowance and the beta credit cover about 660 hours a month of a ten-person voice room during the beta** (audio only), and the free allowance alone about 330 hours after it. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-audio-only-room-flutter%2Fserver&project-name=recipe-audio-only-room-flutter&repository-name=recipe-audio-only-room-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%20at%20least%2012%20characters%20for%20the%20app&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | The join screen (`_join()`: microphone permission, connect, publish the microphone) and the voice room |
| [`lib/members.dart`](lib/members.dart) | The member list: state of each microphone, order, the line under the title |
| [`lib/token_client.dart`](lib/token_client.dart) | Asks the token server for a token, and again when the SDK reconnects |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode and signs an audio-only token with `@purpleume/server` |
| [`server/api/token.js`](server/api/token.js), [`server/server.mjs`](server/server.mjs) | The same handler as a Vercel Function and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-audio-only-room-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-audio-only-room-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; the app picks the right one.

4. Enter the passcode, keep the room `voice-demo` and tap **Join**. Join from a second emulator or phone to have someone to talk to. Use headphones.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-audio-only-room-flutter/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile) and checks `GET /healthz` ([`railway.json`](server/railway.json)).

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The server signs a token with `maxResolution: 'audio'` and `grants.sources: ['microphone']`. The first participant fixes a room's resolution, and a token with another value is refused (`forbidden`, `room_resolution_mismatch`), so every token of these rooms says `audio`. The answer carries a seat that the app sends back for a fresh token, so a reconnection stays the same participant.
2. **The permission.** Only the microphone: Android asks with `permission_handler` before joining, iOS asks the first time the microphone starts. The manifest and `Info.plist` declare no camera.
3. **Joining.** `Room.connect(token, getToken: ...)` and `localParticipant.publishMicrophone()`. A camera would be refused with `forbidden`: the token does not allow it.
4. **The list.** The room is a `ChangeNotifier`; the list rebuilds from `remoteParticipants` after every event. Each member's microphone publication gives "Microphone on", "Muted", or "Listening" without a microphone. Received audio plays by itself.
5. **Mute, reconnecting, leaving.** **Mute** calls `setMuted` on your microphone. While the SDK reconnects after a network change, `room.state` is `reconnecting` and the line under the title says so. **Leave**, the back button and closing the screen call `room.disconnect()`. A room closed by a spending limit ends with the reason `spending_limit`, and the app says so.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in: anyone who knows it can join any room of this app under any name. Replace it with your own authentication, and decide on the server who may join which room.
- **The server address.** Deploy `server/` (the button above, or Railway) and build the app with its address:

  ```sh
  flutter build apk --dart-define=TOKEN_SERVER=https://your-token-server.example.com
  ```

  Debug builds allow plain `http://` to your computer ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **With the screen locked.** For a voice room people keep running in their pocket, add the `audio` background mode on iOS and a foreground service with the microphone type on Android, and test with the screen off.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, build with `--dart-define=TOKEN_SERVER=` and the deployed address |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| `Allow the microphone to talk in the room.` | Allow the microphone for the app in the system settings |
| `forbidden` with `room_resolution_mismatch` | A room of the same name is open with video tokens. Use another room name |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the member list (state, order, the line under the title), of the token request in the app, and of the token server (the passcode, the room and name checks, the seat, and `maxResolution: 'audio'` with the microphone only). `ci.sh` runs both, with `flutter analyze`.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [concepts: room resolution](https://purpleume.com/docs/concepts/).
