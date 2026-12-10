# Online clinic visits in Jetpack Compose

A visit app for Android, in Kotlin with Jetpack Compose and the [purpleUMe Android SDK](https://purpleume.com/docs/android-sdk/). A clinician signs in, creates a visit and sends the patient its id. The patient types the id and a name, allows the camera and the microphone, and waits. The clinician sees them waiting and for how long, taps **Admit**, then **Join**, and both are in a two-person video call. **End visit** closes the room. The waiting room is the app's own state on the server in `server/`: the server makes the patient's token only after the clinician has admitted that patient, so nobody can enter a visit early. The API key secret never reaches the app.

The same use case in other stacks: [Next.js](../telehealth), [Flutter](../telehealth-flutter), [Express](../telehealth-express), [Angular](../telehealth-angular), [Django](../telehealth-django), [Laravel](../telehealth-laravel). The Compose basics are in [`jetpack-compose`](../jetpack-compose).

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person visits a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Waiting costs nothing: the patient joins the room only once admitted. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=telehealth-jetpack-compose%2Fserver&project-name=telehealth-compose-server&repository-name=telehealth-compose-server&env=PURPLEUME_API_SECRET,CLINICIAN_PASSCODE&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)%2C%20and%20a%20passcode%20of%2012%20or%20more%20characters%20for%20the%20clinicians&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button deploys the server only, adds an Upstash Redis database for the visits, and asks for your API key secret and the clinicians' passcode. The app is built on your computer. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile; with one instance there it keeps the visits in memory unless you set the Upstash variables.

| File | What it does |
| --- | --- |
| [`app/src/main/kotlin/com/example/telehealth/ClinicViewModel.kt`](app/src/main/kotlin/com/example/telehealth/ClinicViewModel.kt) | Check-in and the waiting room, the clinician's list, Admit, Join, End visit, and the visit's room |
| [`app/src/main/kotlin/com/example/telehealth/MainActivity.kt`](app/src/main/kotlin/com/example/telehealth/MainActivity.kt) | Patient or clinician; the patient's form and permissions; the clinician's passcode and list (the new visit's id is copied) |
| [`app/src/main/kotlin/com/example/telehealth/VisitScreen.kt`](app/src/main/kotlin/com/example/telehealth/VisitScreen.kt) | The visit for both sides: the two videos, Mute, Video off, the reconnecting notice; **End visit** for the clinician |
| [`app/src/main/kotlin/com/example/telehealth/Waiting.kt`](app/src/main/kotlin/com/example/telehealth/Waiting.kt) | The visit id in a typed or pasted text, how often to ask while waiting, how long the patient has waited, the words of the visit |
| [`app/src/main/kotlin/com/example/telehealth/ClinicApi.kt`](app/src/main/kotlin/com/example/telehealth/ClinicApi.kt) | The server's routes, with the session as `Authorization: Bearer` |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes: the clinicians' passcode, visits, check-in, status, admit, end, and the two tokens |
| [`server/lib/visits.ts`](server/lib/visits.ts) | The visits and their status: `open`, `waiting`, `admitted`, `ended` |
| [`server/lib/kv.ts`](server/lib/kv.ts) | The visits in memory on your computer, in Upstash Redis when it is deployed |
| [`server/lib/session.ts`](server/lib/session.ts) | The clinician's and the patient's sessions, signed by the server |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your computer, Docker, Railway) |

## Run it

You need Android Studio (or JDK 17 or later and the Android SDK) with an emulator running Android 7.0 or later, Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/telehealth-jetpack-compose/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of at least 12 characters as `CLINICIAN_PASSCODE`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001. The emulator reaches it as `10.0.2.2:3001`, which is what the app uses unless you say otherwise.
3. Open the `telehealth-jetpack-compose` folder in Android Studio and run the `app` configuration on two emulators or phones, or `./gradlew installDebug`.
4. On the first, tap **I am a clinician**, sign in with the passcode and tap **New visit**. The visit id is copied.
5. On the second, tap **I am a patient**, paste or type the id, type a name and tap **I am ready**. The patient now waits.
6. On the clinician's list the visit shows the patient waiting. Tap **Admit**, then **Join**. The patient enters the visit by itself. Use headphones or mute the speakers.

On a phone connected with USB: `adb reverse tcp:3001 tcp:3001`, then `./gradlew installDebug -PserverUrl=http://127.0.0.1:3001`.

## How it works

1. **The visit.** **New visit** makes a visit with a random 24-character id. Its room is `visit-<id>`; nobody types or sees the room name.
2. **Check-in.** The patient's `POST /api/visits/<id>/check-in` makes a random identity and seals it, with the visit id and the name, into a session signed by the server. The first check-in owns the visit: a second phone with the same id is refused. The visit is now `waiting`.
3. **The waiting room.** `ClinicViewModel` asks `GET /api/visits/<id>/status` every three seconds from `viewModelScope`, so a rotation does not restart the wait. The patient is not in the purpleUMe room while waiting, so waiting costs nothing. After an hour the app stops asking and offers **Keep waiting**.
4. **Admit.** The clinician's list shows each waiting patient and how long they have waited. **Admit** sets the visit to `admitted`. Only then does `POST /api/visits/<id>/token` give the patient a token: 403 before, 410 after the visit ended. The token has the room, the identity and the name from the server, `sources: ['camera', 'microphone']`, `message: false`, and is valid for ten minutes.
5. **The call.** The patient's screen asked for `CAMERA` and `RECORD_AUDIO` with `rememberLauncherForActivityResult` before check-in; the SDK never asks by itself. Both sides call `Room.connect(context, token, ConnectOptions(getToken = ...))` with the token request as `getToken`, and publish the camera and the microphone, each on its own, so the visit goes on with the microphone when there is no camera.
6. **End visit.** The clinician's **End visit** sets the visit to `ended` and closes the room with the REST API (`rooms.close`), which disconnects the patient too. The patient's app shows `The visit has ended.`

Each video is the SDK's `TextureViewRenderer` in `AndroidView`, detached and released in `onRelease`.

## Before you go live

- **Your sign-in.** The clinicians' passcode stands in for your clinicians' accounts. Patients would usually reach a visit from a link in your own message or booking system; keep the rule that the server makes the identity and gives the token only after Admit.
- **The server's address.** Deploy `server/`, then build the app with its address: `serverUrl=https://your-server.example.com` in `local.properties`, or `-PserverUrl=...`. Debug builds allow plain `http://` to `10.0.2.2` and `127.0.0.1` only ([`network_security_config.xml`](app/src/debug/res/xml/network_security_config.xml)).
- **Health data.** Whether your service may handle health data, and how, depends on your country and your contracts. purpleUMe carries the media of the call; this sample stores only the visit's status, the patient's name and times, for 12 hours.
- **Background.** When the app goes to the background the SDK pauses the camera. For a visit that should go on with the screen off, start `RoomForegroundService` (see the SDK's README).
- **Spending limit.** Set a spending limit in the dashboard.
- **Release builds** need your signing key. The WebRTC library adds about 10 to 12 MB per ABI: ship an app bundle.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the clinic server` | Check that `npm run dev` is running. On a phone, deploy the server (or use `adb reverse`) and build the app with `-PserverUrl=...` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Set CLINICIAN_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| On Vercel, an error about Upstash | The visits need Upstash Redis there. Add it from the Storage tab, or deploy with the button |
| `someone else has checked in for this visit` | Another phone checked in to this visit first. Create a new visit |
| The patient keeps waiting | The clinician has not tapped **Admit** yet. The clinician's list refreshes itself every few seconds |
| `Allow the camera and the microphone` | Allow them for the app in the system settings |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
./gradlew testDebugUnitTest
(cd server && npm install && npm test)
```

runs the JVM unit tests of the waiting room's rules (the visit id in a pasted text, when to stop asking, how long someone waited) and of the app's requests, and the server's tests: no token for the patient before Admit or after End visit, a second check-in refused, the clinicians' routes refused without the passcode's session, End visit closing the room, and the token's room, identity, lifetime and grants. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with a debug build and the server's type check.

More: [Android SDK](https://purpleume.com/docs/android-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
