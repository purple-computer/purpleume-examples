# Online clinic visits in SwiftUI

A visit app for iPhone and iPad, in SwiftUI with the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`). A clinician signs in, creates a visit and sends the patient its id. The patient types the id and a name, allows the camera and the microphone, and waits. The clinician sees them waiting and for how long, taps **Admit**, then **Join**, and both are in a two-person video call. **End visit** closes the room. The waiting room is the app's own state on the server in `server/`: the server makes the patient's token only after the clinician has admitted that patient, so nobody can enter a visit early. The API key secret never reaches the app.

The same use case in other stacks: [Next.js](../telehealth), [Jetpack Compose](../telehealth-jetpack-compose), [Flutter](../telehealth-flutter), [Express](../telehealth-express), [Laravel](../telehealth-laravel). The SwiftUI basics are in [`swiftui`](../swiftui).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth-swiftui%2Fserver&project-name=telehealth-swiftui-server&repository-name=telehealth-swiftui-server&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20clinicians&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, adds an Upstash Redis database for the visits, and asks for your API key secret and the clinicians' passcode. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile; with one instance there it keeps the visits in memory unless you set the Upstash variables.

| File | What it does |
| --- | --- |
| [`App/Sources/ClinicModel.swift`](App/Sources/ClinicModel.swift) | Check-in and the waiting room, the clinician's list, Admit, Join, End visit, and the visit's room |
| [`App/Sources/TelehealthApp.swift`](App/Sources/TelehealthApp.swift) | Patient or clinician; the patient's form and the wait; the clinician's passcode and list (the new visit's id is copied) |
| [`App/Sources/VisitView.swift`](App/Sources/VisitView.swift) | The visit for both sides: the two videos (the SDK's `TrackVideoView`), Mute, Video off, the reconnecting notice; **End visit** for the clinician |
| [`App/Sources/URLSessionHTTP.swift`](App/Sources/URLSessionHTTP.swift) | The requests to the clinic server, with `URLSession` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `Telehealth.xcodeproj` is committed), the server's address, and the camera and microphone texts |
| [`Core/`](Core) | A Swift package without UI or SDK: the server's routes with the session as `Authorization: Bearer`, the visit id in a pasted text, how often to ask while waiting, how long the patient has waited, the words of the visit. Its tests run with `swift test` on macOS and Linux |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: the clinicians' passcode, visits, check-in, status, admit, end, and the two tokens |
| [`server/lib/visits.ts`](server/lib/visits.ts) | The visits and their status: `open`, `waiting`, `admitted`, `ended` |
| [`server/lib/kv.ts`](server/lib/kv.ts) | The visits in memory on your Mac, in Upstash Redis when it is deployed |
| [`server/lib/session.ts`](server/lib/session.ts) | The clinician's and the patient's sessions, signed by the server |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your Mac, Docker, Railway) |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CLINICIAN_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001, which is where the app looks for it (`TOKEN_SERVER_URL` in `App/Config.xcconfig`). The iOS Simulator on the same Mac reaches it there.
3. Open `App/Telehealth.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Run it on two simulators, or a simulator and an iPhone.
4. On the first, tap **I am a clinician**, sign in with the passcode and tap **New visit**. The visit id is copied.
5. On the second, tap **I am a patient**, paste or type the id, type a name and tap **I am ready**. The patient now waits.
6. On the clinician's list the visit shows the patient waiting. Tap **Admit**, then **Join**. The patient enters the visit by itself. Use headphones or mute the speakers.

The iOS Simulator has no camera: there the app joins with the microphone only and shows the other side's video. On an iPhone, set your team under *Signing & Capabilities* and put an address the phone can reach in `App/Config.xcconfig` (your Mac's address on the same Wi-Fi with `HOST=0.0.0.0 npm run dev`, or your deployed server's `https://` address).

## How it works

1. **The visit.** **New visit** makes a visit with a random 24-character id. Its room is `visit-<id>`; nobody types or sees the room name.
2. **Check-in.** The patient's `POST /api/visits/<id>/check-in` makes a random identity and seals it, with the visit id and the name, into a session signed by the server. The first check-in owns the visit: a second phone with the same id is refused. The visit is now `waiting`.
3. **The waiting room.** `ClinicModel` asks `GET /api/visits/<id>/status` every three seconds from a `Task` it owns, so redrawing the views does not restart the wait. The patient is not in the purpleUMe room while waiting, so waiting costs nothing. After an hour the app stops asking and offers **Keep waiting**.
4. **Admit.** The clinician's list shows each waiting patient and how long they have waited. **Admit** sets the visit to `admitted`. Only then does `POST /api/visits/<id>/token` give the patient a token: 403 before, 410 after the visit ended. The token has the room, the identity and the name from the server, `sources: ['camera', 'microphone']`, `message: false`, and is valid for ten minutes.
5. **The call.** The app asks for the camera and the microphone with `AVCaptureDevice.requestAccess` before check-in and before Join. Both sides call `Room.connect(token:options:)` with the token request as `options.tokenProvider`, and publish the camera and the microphone each on its own, so the visit goes on with the microphone when there is no camera.
6. **End visit.** The clinician's **End visit** sets the visit to `ended` and closes the room with the REST API (`rooms.close`), which disconnects the patient too. The patient's app shows `The visit has ended.`

**Mute** and **Video off** call `setMuted(source:muted:)` with your own mute (`mutedByPublisher`). While the server mutes a track, unmuting throws `forbidden` and the app says only the server can lift it. The SDK sets up the audio session for a call; with the `audio` background mode in `Info.plist`, the visit's audio goes on while the app is in the background, and the camera pauses there and comes back by itself.

## Before you go live

- **Your sign-in.** The clinicians' passcode stands in for your clinicians' accounts. Patients would usually reach a visit from a link in your own message or booking system; keep the rule that the server makes the identity and gives the token only after Admit.
- **The server's address.** Deploy `server/`, then put its `https://` address in `App/Config.xcconfig`. The `NSAllowsLocalNetworking` entry in `Info.plist` lets debug runs use plain `http://` on your Mac and local network only.
- **The test switch.** The first screen reads `CALL_VISIT` and `CALL_NAME` from the launch environment to check a patient in, for automated runs. It is compiled into debug builds only.
- **Health data.** Whether your service may handle health data, and how, depends on your country and your contracts. purpleUMe carries the media of the call; this sample stores only the visit's status, the patient's name and times, for 12 hours.
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the clinic server` | Check that `npm run dev` is running. On an iPhone, `127.0.0.1` is the phone: put your Mac's address or your deployed server in `App/Config.xcconfig` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| On Vercel, an error about Upstash | The visits need Upstash Redis there. Add it from the Storage tab, or deploy with the button |
| `someone else has checked in for this visit` | Another phone checked in to this visit first. Create a new visit |
| The patient keeps waiting | The clinician has not tapped **Admit** yet. The clinician's list refreshes itself every few seconds |
| `No camera on this device` | Expected in the iOS Simulator. Run on an iPhone to send video |
| `Allow the camera and the microphone` | Allow them for the app in Settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (the waiting room's rules: the visit id in a pasted text, when to stop asking, how long someone waited, and the app's requests with a fake HTTP client) and the server's tests: no token for the patient before Admit or after End visit, a second check-in refused, the clinicians' routes refused without the passcode's session, End visit closing the room, and the token's room, identity, lifetime and grants. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with the server's type check and build.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
