# Random video chat in Angular

The [random video chat](../random-chat) rewritten as an Angular app with standalone components and signals. Strangers are paired one to one for a video call, with text chat, a **Next** button and a **Report** button. purpleUMe checks every video and blurs or hides what it flags; this application removes whoever is flagged or reported and keeps them out of matching for a day. One injectable [`ChatService`](src/app/chat.service.ts) owns the search, the purpleUMe room and the chat, and small functions next to the app run the queue and sign the tokens.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=random-chat-angular&project-name=random-chat-angular&repository-name=random-chat-angular&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the queue, and asks for one value: your API key secret. On Vercel, `ng build` writes the app to static files, the files in `api/` run as functions, and [`vercel.json`](vercel.json) names the output folder and sends `/chat` to `index.html`. [`render.yaml`](render.yaml) deploys it to Render instead, as one process that keeps the queue in memory.

| File | What it does |
| --- | --- |
| [`src/app/chat.service.ts`](src/app/chat.service.ts) | Searching, the call with `@purpleume/rtc`, Next, Report and the text chat, as signals |
| [`src/app/chat.ts`](src/app/chat.ts), [`src/app/tile.ts`](src/app/tile.ts), [`src/app/chat-box.ts`](src/app/chat-box.ts) | The chat view: provides `ChatService`, shows the status, the controls, both videos with the moderation captions, and the chat box |
| [`src/app/rules.ts`](src/app/rules.ts), [`src/app/app.routes.ts`](src/app/app.routes.ts) | The rules page, and a guard that keeps `/chat` closed until they are accepted |
| [`api/match.js`](api/match.js) | Puts the visitor in the queue, and answers with a token once they are paired |
| [`api/token.js`](api/token.js), [`api/leave.js`](api/leave.js) | A new token for the current match when the SDK reconnects; out of the queue and the match |
| [`api/report.js`](api/report.js) | Removes the person the visitor is talking to, and bans them from matching |
| [`api/webhooks/purpleume.js`](api/webhooks/purpleume.js) | Removes and bans whoever moderation flags (optional) |
| [`api/_lib.js`](api/_lib.js) | The visitor cookie and identity, request limits, the token (`mint`) and `removeAndBan` |
| [`api/_store.js`](api/_store.js) | The queue: in memory on your computer and on Render, in Upstash Redis on Vercel |
| [`server/index.ts`](server/index.ts) | For your computer and for Render: `/healthz`, the same functions, and the built app |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of the server with the built app, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-angular
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the functions and `ng serve` together:

   ```sh
   npm run dev
   ```

4. Open http://localhost:4200 in a normal window and in a private window, accept the rules in both, and press **Start**. The two are paired. Open a third window (another browser, or another private window profile) to see **Next** pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person. On your computer the queue is kept in memory, so it is empty again when the server restarts. `npm run build` writes the app to `dist/app/browser`, and `npm start` serves it with the functions on http://localhost:3000, as the container does.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `random-chat-angular/render.yaml`. Render asks for the secrets, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. The service is one process, so the queue stays in memory; set the Upstash variables to keep it in Redis instead.

## How it works

1. **Routes.** `/` shows the rules. `/chat` is loaded lazily with `loadComponent`, behind a functional `canActivate` guard that sends anyone who has not accepted the rules back to `/`.
2. **Matching.** `ChatService` posts to `/api/match` once a second with `HttpClient`. The first person waits; the next one is paired with them, and the server makes a new room name for the two of them (`random-<uuid>`). Both get a token for that room and nothing else. In Redis this is one Lua script, so two people arriving at the same moment never end up in a room of three.
3. **Identity.** Each visitor gets a random id in an HTTP-only cookie. The server decides the room and the identity; the browser never sends either. The identity is an HMAC of the cookie value, not the value itself: the other person sees the identity, and the cookie value would let them act as you.
4. **One service per chat view.** `ChatComponent` lists `ChatService` in its own `providers`; `DestroyRef.onDestroy` leaves the room and the queue when the view goes, and `pagehide` sends `/api/leave` with `navigator.sendBeacon` when the tab closes. Every search, call and stop gets a generation number, so work started for an old one stops when it notices.
5. **The call.** `Room.connect(token, { getToken, messages: true })` joins the room; `getToken` posts to `/api/token` for a fresh token on reconnect. On every participant, track and moderation event the service refreshes its signals, and `[appAttachTrack]` attaches the tracks to `<video>` and `<audio>`.
6. **Next.** The page leaves the room, tells `/api/leave`, and searches again. When the other person leaves (`participantLeft`), the page searches again by itself. Two people who just talked are not paired again for five minutes.
7. **Chat.** Lines go out with `room.sendMessage(text, { topic: 'chat' })` and come in on the `message` event. Right after the message channel opens, a first send can answer `not_connected`; the service sends it once more half a second later.
8. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the caption says it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
9. **Report.** The server already knows who the visitor is talking to, so the browser sends nothing. The server bans that person from matching for a day (by id, and by IP address when it is known), then removes them from the room with `participants.remove(room, identity, { ban: true })`. The room ban lasts until their current token expires; the matching ban keeps them from getting a new one.
10. **Limits.** Every function counts requests per visitor and per IP address, so one client cannot drain the queue or your allowance.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the environment as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The function verifies the signature on the raw body (`request.text()`, never parsed first) with `verifyWebhookRequest`, handles each event id once, and on `moderation.flagged` removes and bans the flagged person in the same way as a report.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The button on the rules page is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes. For strangers on camera, set the fail mode to `closed`, or move to a paid plan.
- **Your rule for flagged video.** This example removes anyone who is flagged. Change [`api/webhooks/purpleume.js`](api/webhooks/purpleume.js) if your service needs a different rule, for example only for the `block` action.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **IP addresses.** On Vercel the visitor's address comes from the platform. `server/index.ts` passes `X-Forwarded-For` on only with `TRUST_PROXY=1`; set it only behind a proxy that writes that header itself, as Render's does.
- **The secrets.** Keep them in the server's environment. Angular's `environment.ts` files are compiled into the browser bundle and are not the place for them.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the queue needs Redis: add Upstash under Storage in the project, and deploy again |
| `The server answered 502` or `500`, and `http proxy error` in the log | The functions are not running on port 3000. Start them with `npm run dev`, which runs both |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; restart the server to clear it on your computer |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this site reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the functions and the queue with Vitest (pairing, Next, leaving, bans, request limits, the visitor cookie and identity, the token's room, grants and moderation, Report with a stand-in REST client, and the webhook's signature check and event ids), then `ng test` for the `appAttachTrack` directive and the chat helpers. No request goes to purpleUMe.

More: [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
