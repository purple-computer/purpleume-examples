# Dating app video call in SwiftUI

A one-to-one video call between two matched people, for iPhone in SwiftUI with the [purpleUMe iOS SDK](https://purpleume.com/docs/ios-sdk/) (`PurpleumeRTC`). One taps **Video call**; the other's phone shows the incoming call with **Accept** and **Decline** while the app is open; both join a room that only the two of them can enter. **Report** ends the call, removes the other person and keeps them from calling again. Video is moderated. The server in `server/` keeps the calls, signs the connection tokens and receives the moderation webhook; the API key secret never reaches the app.

The same use case in other stacks: [Next.js](../dating-call), [Jetpack Compose](../dating-call-jetpack-compose), [Flutter](../dating-call-flutter), [Laravel](../dating-call-laravel). The SwiftUI basics are in [`swiftui`](../swiftui).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=dating-call-swiftui%2Fserver&project-name=dating-call-swiftui-server&repository-name=dating-call-swiftui-server&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...).%20Then%20add%20an%20Upstash%20Redis%20database%20under%20Storage&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button deploys the server only; add an Upstash Redis database to the Vercel project under **Storage** for the calls. The app is built with Xcode on your Mac. [`server/railway.json`](server/railway.json) deploys the same server to Railway from its Dockerfile, where one instance can keep the calls in memory.

| File | What it does |
| --- | --- |
| [`App/Sources/PhoneModel.swift`](App/Sources/PhoneModel.swift) | Sign-in, the latest call from the server, ringing, and the room of an answered call |
| [`App/Sources/DatingCallApp.swift`](App/Sources/DatingCallApp.swift) | Sign in as Alex or Sam, the matches, the incoming and outgoing call, the poll while the app is active |
| [`App/Sources/CallView.swift`](App/Sources/CallView.swift) | The other person large and you small (the SDK's `TrackVideoView`), Mute, Video off, Report and End |
| [`App/Sources/URLSessionHTTP.swift`](App/Sources/URLSessionHTTP.swift) | The requests to the server, with `URLSession` |
| [`App/project.yml`](App/project.yml), [`App/Config.xcconfig`](App/Config.xcconfig), [`App/Info.plist`](App/Info.plist) | The project (XcodeGen; the generated `DatingCall.xcodeproj` is committed), the server's address, and the camera and microphone texts |
| [`Core/`](Core) | A Swift package without UI or SDK: the server's routes (sign in, call, accept, end, token, report), which screen a call means, and what to say when it ends. Its tests run with `swift test` on macOS and Linux |
| [`server/lib/app.ts`](server/lib/app.ts) | The routes, the token for one call, the report and the webhook |
| [`server/lib/users.ts`](server/lib/users.ts) | Two users and who is matched with whom: a stand-in for your accounts and matches |
| [`server/lib/store.ts`](server/lib/store.ts), [`memory-store.ts`](server/lib/memory-store.ts), [`redis-store.ts`](server/lib/redis-store.ts) | Calls, blocks and webhook deliveries, in memory or in Upstash Redis |
| [`server/api/index.ts`](server/api/index.ts), [`server/server.ts`](server/server.ts) | The same routes as a Vercel Function, and as a Node.js server (your Mac, Docker, Railway) |

## Run it

You need a Mac with Xcode 16 or later (the app targets iOS 17), Node.js 22.9 or later, and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Start the server:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-swiftui/server
   npm install
   cp .env.example .env
   ```

   Put the secret in `.env` as `PURPLEUME_API_SECRET`, then:

   ```sh
   npm run dev
   ```

   It listens on http://127.0.0.1:3001 and keeps the calls in memory. That is where the app looks for it (`TOKEN_SERVER_URL` in `App/Config.xcconfig`); the iOS Simulator on the same Mac reaches it there.
3. Open `App/DatingCall.xcodeproj` in Xcode. Xcode fetches the SDK (`purpleume-ios-sdk`, exact version `0.1.0-beta.4`) the first time. Run it on two simulators, or a simulator and an iPhone.
4. Sign in as Alex on one and as Sam on the other. Tap **Video call** on one and **Accept** on the other. Use headphones or mute the speakers.

The iOS Simulator has no camera: there the app joins with the microphone only and shows the other person's video. On an iPhone, set your team under *Signing & Capabilities* and put an address the phone can reach in `App/Config.xcconfig` (your Mac's address on the same Wi-Fi with `HOST=0.0.0.0 npm run dev`, or your deployed server's `https://` address).

## How it works

1. **Who is calling.** `POST /api/sign-in` stands in for your sign-in: it seals the user into a session signed by the server, which `DatingServer` in `Core/` (an actor) keeps and sends as `Authorization: Bearer <session>`. Only two matched users may call each other ([`server/lib/users.ts`](server/lib/users.ts)).
2. **Ringing.** `POST /api/call` creates a call with its own room `call-<uuid>`. While the app is active, a `.task(id:)` tied to `scenePhase` asks `GET /api/call` once a second; the person called sees the incoming call, the caller sees it ring. A call nobody answers within 30 seconds is missed, and one where an app stopped asking for 20 seconds is canceled or lost.
3. **Joining.** When the call turns `active`, `PhoneModel` asks `POST /api/token`, which answers only for the two people of an accepted call: a token for that room with `AccessToken.mint`, camera and microphone, `message: false`, `moderation: true`, valid for ten minutes. The app asked for the camera and the microphone with `AVCaptureDevice.requestAccess` before **Video call** and **Accept**; `Room.connect(token:options:)` joins with the same request as `options.tokenProvider`, then publishes both.
4. **Ending.** **End** calls `POST /api/call/end`; the next poll on both sides sees the call ended, the app leaves the room with `room.disconnect()` and says why.
5. **Report.** `POST /api/report` blocks the pair from calling each other for 30 days, ends the call and removes the other person from the room with `ban: true`. The app asks for a confirmation first.
6. **Moderation.** Flagged video is blurred or covered by the SDK's `VideoView`, your own preview included, and the tile says so from `publication.moderation`. With the webhook set up, a `moderation.flagged` event also removes that person and closes the call's room.

The app does not ring when it is closed or suspended. To reach someone whose app is not open, send a push notification from your backend when `POST /api/call` creates a call, and open the incoming call screen from it.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the server (the button above, or Railway), so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the server's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The server checks the signature on the raw body with `verifyWebhookRequest` and handles each delivery once.

## Before you go live

- **Your sign-in and matches.** Replace the two users with your accounts and your matches table. Keep the rule that the server decides who may call whom, the room and the identity.
- **The server's address.** Deploy `server/`, then put its `https://` address in `App/Config.xcconfig`. The `NSAllowsLocalNetworking` entry in `Info.plist` lets debug runs use plain `http://` on your Mac and local network only.
- **The test switches.** The sign-in screen reads `CALL_USER` and `CALL_AUTOACCEPT` from the launch environment, for automated runs. It is compiled into debug builds only.
- **Moderation fail mode.** Choose in the dashboard what happens to video while moderation cannot check it.
- **Spending limit.** Set a spending limit in the dashboard.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Cannot reach the server at http://127.0.0.1:3001` | Check that `npm run dev` is running. On an iPhone, `127.0.0.1` is the phone: put your Mac's address or your deployed server in `App/Config.xcconfig` |
| `Set PURPLEUME_API_SECRET (see .env.example).` | Put the secret in `server/.env` and restart, or add it to the deployment's environment variables |
| `Add an Upstash Redis database to the project` | On Vercel, add one under Storage; calls kept in memory would not reach the other person there |
| The other phone shows nothing | Its app must be open and signed in as the other user on the same server |
| `No camera here (the iOS Simulator has none)` | Expected in the Simulator. Run on an iPhone to send video |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| Xcode cannot resolve `purpleume-ios-sdk` | *File > Packages > Reset Package Caches*. The version is a beta: keep *Exact Version* `0.1.0-beta.4` |

## Test

```sh
swift test --package-path Core
(cd server && npm install && npm test)
```

runs the tests of `Core/` (the requests with a fake HTTP client, the screens and the words for a call that ended) and the server's tests: calling, accepting, declining, missed and lost calls, tokens only for the two people of an accepted call, reports and blocks, and the webhook's signature check. No request goes to purpleUMe. [`ci.sh`](ci.sh) runs them with the server's type check and build.

More: [iOS SDK](https://purpleume.com/docs/ios-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
