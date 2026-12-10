# Highlight who is speaking in a Flutter video call

A Flutter call screen that draws a green border around the tile of whoever is talking, your own tile included. The [`purpleume`](https://pub.dev/packages/purpleume) package plays the others' audio but gives the app no audio levels, so a small Go service in `server/` joins each room as a listener with the Go SDK's `rtc` package, decides who is speaking from their microphones, and pushes the list to the apps over a WebSocket. The same service signs the apps' connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. The listener is a participant too and counts as one. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

The Go service holds WebSockets and stays in the room, so it runs as a long-lived container (Railway, below), not as a serverless function.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | The join screen and the call; each tile listens to the set of speakers and draws its border |
| [`lib/speaking.dart`](lib/speaking.dart) | `SpeakingFeed`: the WebSocket to the service, with retries; the set is empty while it is down |
| [`lib/token_client.dart`](lib/token_client.dart) | Asks the service for a token, and again when the SDK reconnects |
| [`server/meter.go`](server/meter.go) | Joins a room with `rtc.Connect`, reads every microphone, pushes the speakers to the room's WebSockets |
| [`server/speaking.go`](server/speaking.go) | `Detector`: speaking or not, from the bitrate of each Opus stream, with hold times |
| [`server/token.go`](server/token.go), [`server/main.go`](server/main.go) | `POST /api/token`, `GET /ws`, `GET /healthz` and the settings |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the service and its Railway settings |

## Run it

You need Flutter 3.44 or later, Go 1.26 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the service:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-active-speaker-flutter/server
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CALL_PASSCODE`, then:

   ```sh
   go run .
   ```

3. In another terminal, start the app from the `recipe-active-speaker-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; the app picks the right one.

4. Enter the passcode, keep the room `speaker-demo` and tap **Join**. Join from a second emulator or phone, use headphones, and talk in turn.

### On Railway

Create a project from your copy of this repository, set the service's root directory to `recipe-active-speaker-flutter/server`, and add `PURPLEUME_API_SECRET` and `CALL_PASSCODE` as variables. Railway builds the [`Dockerfile`](server/Dockerfile), checks `GET /healthz` ([`railway.json`](server/railway.json)) and serves WebSockets on the same address. Run one instance: the meters live in its memory.

## How it works

1. **The token.** The app sends `POST /api/token` with the passcode in the `Authorization` header and `{ room, name }`. The service signs a token allowing the camera and the microphone, with a seat for reconnecting as the same participant, and starts the room's meter if it is not running.
2. **The listener.** The meter joins with `rtc.Connect` as `speaker-meter`, with a token that publishes nothing (`publish: false`, no sources, no messages), and `Subscribe: rtc.SubscribeAudio`: microphones only, no video. It leaves after the room has had nobody else for 30 seconds, and the next token brings it back.
3. **Speaking or not, without decoding.** For each microphone, `ReadSample` gives the Opus packets. A browser or a phone encodes speech with a variable bitrate: silence and steady noise come out small, speech large. The detector smooths the bitrate of each stream; above `SPEAKING_KBPS` (16 kbit/s) for 150 ms someone starts speaking, below it for 600 ms they stop, so pauses between words do not flicker. A muted microphone sends nothing, and a tick ends its speaking.
4. **The WebSocket.** The app opens `GET /ws?room=...` with the same passcode. It receives `{"speaking": [...]}` at once and whenever the list changes, never on every packet.
5. **The tiles.** The speakers live in a `ValueNotifier<Set<String>>`. Each tile wraps its border in a `ValueListenableBuilder`, so a change redraws borders only, not the video or the grid. The grid leaves out `speaker-meter`. While the WebSocket is down the set is empty: no border shows a stale state, and the feed connects again after 1, 2, 4, 8, then every 10 seconds.

## Before you go live

- **Sign-in.** The passcode stands in for your sign-in, for the token and for the WebSocket: anyone who knows it can join any room of this app and read who speaks in it. Replace it with your own authentication, and check on the WebSocket that the user is in that room.
- **Tune on real microphones.** Start the service with `LOG_LEVELS=1`: it logs each microphone's bitrate once a second. Talk and stay quiet with your users' phones and headsets, and set `SPEAKING_KBPS` between the two. Encoders differ, and loud background noise reads as speech.
- **The server address.** Build the app with the deployed address; the WebSocket uses `wss://` when the address is `https://`:

  ```sh
  flutter build apk --dart-define=TOKEN_SERVER=https://your-service.example.com
  ```

  Debug builds allow plain `http://` to your computer ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **One listener per room.** Each open room has one more participant, which counts towards the room's limit and its minutes.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `go run .` in `server/`. On a phone, build with `--dart-define=TOKEN_SERVER=` and the deployed address |
| `wrong passcode` | Enter the `CALL_PASSCODE` of `server/.env` |
| No border ever | Look for `listening` in the service's log, then run it with `LOG_LEVELS=1` and compare the bitrates with `SPEAKING_KBPS` |
| A border that never goes away | Background noise above the threshold: raise `SPEAKING_KBPS` |
| A tile named `speaker-meter` | The app filters it out by identity; keep `meterIdentity` in `lib/speaking.dart` the same as in `server/meter.go` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |

## Test

```sh
flutter test
(cd server && go test ./...)
```

runs the tests of the feed (the WebSocket address, the messages, the retry delays), of the token request in the app, and of the service (the detector's hold times, pauses and silent tracks; the passcode, the room and name checks, the seat and the token's grants; the WebSocket without a passcode). `ci.sh` runs both, with `flutter analyze` and `go vet`.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [join from the server](https://purpleume.com/docs/join-from-server/).
