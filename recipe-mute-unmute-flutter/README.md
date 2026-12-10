# Mute and camera-off controls in Flutter

A Flutter call screen with a microphone button and a camera button, and a tile for everyone that shows a microphone-off badge when they are muted and their initials when their camera is off. A host, who joins with a second passcode, long-presses someone's tile to mute their microphone or camera from the server; that person's app says so and cannot unmute until the host allows it again. The app uses the [`purpleume`](https://pub.dev/packages/purpleume) package; a token server in `server/` signs the tokens and calls the REST API for the host.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-mute-unmute-flutter%2Fserver&project-name=recipe-mute-unmute-flutter&repository-name=recipe-mute-unmute-flutter&env=PURPLEUME_API_SECRET,CALL_PASSCODE,HOST_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20two%20different%20passcodes%20of%20at%20least%2012%20characters%2C%20for%20guests%20and%20for%20hosts&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the token server only. The app is built on your computer.

| File | What it does |
| --- | --- |
| [`lib/main.dart`](lib/main.dart) | The join screen and the call: `_toggle()` mutes your own track, `_hostMute()` asks the server to mute someone else |
| [`lib/tile_state.dart`](lib/tile_state.dart) | What a tile and a button show, from the publications' muted state |
| [`lib/token_client.dart`](lib/token_client.dart) | Asks the token server for a token, and calls `/api/mute` for a host |
| [`server/lib/token.js`](server/lib/token.js) | Checks the passcode (guest or host) and signs the token with `@purpleume/server` |
| [`server/lib/mute.js`](server/lib/mute.js) | `POST /api/mute`: checks the host passcode and calls `participants.mute` of the REST API |
| [`server/api/`](server/api/), [`server/server.mjs`](server/server.mjs) | The same handlers as Vercel Functions and as a small Node server (your computer, Railway) |
| [`server/Dockerfile`](server/Dockerfile), [`server/railway.json`](server/railway.json) | The container of the token server and its Railway settings |

## Run it

You need Flutter 3.44 or later, Node.js 20.6 or later, and a purpleUMe account. For Android: Android Studio with an emulator (Android 7.0 or later). For iOS: a Mac with Xcode.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the token server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-mute-unmute-flutter/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose two different passcodes of at least 12 characters: `CALL_PASSCODE` for guests and `HOST_PASSCODE` for hosts. Then:

   ```sh
   npm run dev
   ```

3. In another terminal, start the app from the `recipe-mute-unmute-flutter` folder:

   ```sh
   flutter run
   ```

   The Android emulator reaches your computer as `10.0.2.2`, the iOS Simulator as `127.0.0.1`; the app picks the right one.

4. Join once with the host passcode and once, on a second emulator or phone, with the guest passcode, in the same room. Use headphones or mute the speakers. On the host's screen, long-press the guest's tile.

## How it works

1. **The token.** The app sends `POST /api/token` with a passcode in the `Authorization` header. With `HOST_PASSCODE` the server makes a `host-...` identity and answers `host: true`; with `CALL_PASSCODE` a `user-...` identity. Both tokens allow the camera and the microphone. The answer carries a seat that the app sends back when the SDK asks for a fresh token (`getToken`), so a reconnection stays the same participant, with the same role.
2. **Your own buttons.** `localParticipant.setMuted(publication, muted)` mutes or unmutes your microphone or camera. A muted track stays published and sends nothing, and the others get `TrackMuted`. Each button reads its publication, so it shows the state whoever changed it. When the app goes to the background the SDK pauses the camera by itself.
3. **The tiles.** The room is a `ChangeNotifier`, and the grid rebuilds from it after every event. For each participant, `getPublication(TrackSource.microphone)?.muted` gives the badge and the camera's `muted`, or no camera track yet, gives the initials. The tile's `Semantics` label says "microphone off, camera on" for TalkBack and VoiceOver.
4. **A host mutes someone.** The host's long press sends `POST /api/mute` with `{ room, identity, source, muted }` and the host passcode. The server checks the passcode and calls `participants.mute(room, identity, { muted, sources: [source] })`. Everyone's tile changes when the room reports `TrackMuted`.
5. **Being muted by the host.** The muted person's app sees `mutedByServer` on its own publication and says "The host muted your microphone." While it lasts, `setMuted(publication, false)` throws `forbidden` and changes nothing. A mute from the server holds for that identity and source until the room closes, even across a new publish or a rejoin; only the server lifts it, here with **Allow** in the host's menu (`muted: false`). A track you muted yourself stays muted when the host lifts theirs (`mutedByPublisher`).

## Before you go live

- **Sign-in and roles.** The two passcodes stand in for your sign-in: anyone who knows the host passcode can mute everyone. Replace them with your own authentication, and keep who is a host of which room in your own records; check it in `server/lib/mute.js`.
- **The server address.** Deploy `server/` (the button above, or Railway: root directory `recipe-mute-unmute-flutter/server`, with the three variables) and build the app with its address:

  ```sh
  flutter build apk --dart-define=TOKEN_SERVER=https://your-token-server.example.com
  ```

  Debug builds allow plain `http://` to your computer ([`network_security_config.xml`](android/app/src/debug/res/xml/network_security_config.xml), and `NSAllowsLocalNetworking` in `Info.plist`). Remove `NSAllowsLocalNetworking` before you ship.
- **Keep a record.** `/api/mute` logs who was muted, where and when; store that in your database if your hosts need to see it later.
- **Spending limit.** Set one in the dashboard, so that a leaked passcode cannot run up your bill.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the token server` | Start `npm run dev` in `server/`. On a phone, build with `--dart-define=TOKEN_SERVER=` and the deployed address |
| `wrong passcode` | Enter `CALL_PASSCODE` or `HOST_PASSCODE` of `server/.env` |
| `set CALL_PASSCODE and HOST_PASSCODE ...` | Fill in both, at least 12 characters each and not the same, and restart the server |
| A long press does nothing | Only a host's app opens the menu: join with `HOST_PASSCODE` (the title says "(host)") |
| `Token server: only a host can mute people` | The app joined with the guest passcode |
| `Token server: not in the room` | That person left before the request arrived |
| `device_permission_denied` | Allow the camera and microphone for the app in the system settings |

## Test

```sh
flutter test
(cd server && npm install && npm test)
```

runs the tests of the tile and button state (`TileState.of`, initials, a mute from the server), of the token request in the app, of the token server (guest and host passcodes, the seat keeps the role) and of `/api/mute` (only a host, one source of one participant, bad bodies, someone who is not in the room), with the REST client replaced by a fake. `ci.sh` runs both, with `flutter analyze`.

More: [documentation](https://purpleume.com/docs/), [Flutter SDK](https://purpleume.com/docs/flutter-sdk/), [REST API](https://purpleume.com/docs/api/).
