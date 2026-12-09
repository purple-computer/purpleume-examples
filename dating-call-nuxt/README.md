# Video call for a dating app (Nuxt)

The [dating-call](../dating-call/) example written as a Nuxt application. A one-to-one video call to drop into a dating app, or any app that matches people: an incoming-call screen with Accept and Decline, the call itself with your own preview, mute and camera buttons, Hang up and Report. purpleUMe checks every video and blurs or hides what it flags, and the call screen says so. The server decides who may call whom: only the two people in a call get a token for its room.

The call screens are Vue components in [`app/components/`](app/components/), built on [`@purpleume/rtc`](https://purpleume.com/docs/web-sdk/). Around them is a small Nuxt app with two made-up users, Alex and Sam, and Nitro server routes that show what your server has to do.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=dating-call-nuxt&project-name=dating-call-nuxt&repository-name=dating-call-nuxt&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22upstash%22%2C%22productSlug%22%3A%22upstash-kv%22%2C%22protocol%22%3A%22storage%22%7D%5D)

The button copies this folder to your GitHub account, adds an Upstash Redis database for the calls, and asks for one value: your API key secret. The deployed demo keeps the made-up sign-in, so anyone with the address can be Alex or Sam.

| File | What it does |
| --- | --- |
| [`app/components/VideoCall.vue`](app/components/VideoCall.vue) | The call: joins with `Room.connect`, the other person's video, your preview, Mute, Camera off, Hang up, Report, and the words over a video hidden by moderation |
| [`app/components/IncomingCall.vue`](app/components/IncomingCall.vue), [`OutgoingCall.vue`](app/components/OutgoingCall.vue) | The incoming call (Accept, Decline) and the outgoing one (Cancel) |
| [`app/components/call.css`](app/components/call.css), [`CallAvatar.vue`](app/components/CallAvatar.vue), [`CallMedia.vue`](app/components/CallMedia.vue) | The styles of the call screens, the picture while it rings, and one track in a `<video>` or `<audio>` element |
| [`app/components/Phone.client.vue`](app/components/Phone.client.vue) | The demo app's side: asks the server about calls once a second and shows the right screen; rendered in the browser only |
| [`server/api/call/`](server/api/call/) | Start a call, answer it, end it (cancel, decline, hang up) |
| [`server/api/token.post.ts`](server/api/token.post.ts) | A token for the room of a call, only for the two people in it and only once it is answered |
| [`server/api/report.post.ts`](server/api/report.post.ts), [`server/lib/moderation.ts`](server/lib/moderation.ts) | Removes the other person from the call and keeps the two from calling each other |
| [`server/api/webhooks/purpleume.post.ts`](server/api/webhooks/purpleume.post.ts) | Ends the call when moderation flags a video (optional) |
| [`server/utils/calls.ts`](server/utils/calls.ts) | Shared by the routes: the private runtime config, the store, tokens, limits |
| [`server/lib/users.ts`](server/lib/users.ts), [`server/lib/session.ts`](server/lib/session.ts) | Stand-ins for your users, your matches and your sign-in |
| [`server/lib/memory-store.ts`](server/lib/memory-store.ts), [`server/lib/redis-store.ts`](server/lib/redis-store.ts) | The calls: in memory in one server process, in Redis on Vercel |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The Node.js server in a container, and the Render Blueprint |

## Run it

You need Node.js 22.22 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-nuxt
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the application:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in a normal window and sign in as Alex. Open it again in a private window and sign in as Sam. As Alex, press Video call next to Sam; Sam's window rings. Accept, and you are in a call.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

On your computer the calls are kept in memory, so they are gone when the server restarts. Nothing else is needed.

## How it works

1. **Calling.** Alex presses Video call. The server route checks that Alex and Sam are matched, that neither is already in a call and that neither has blocked the other, then creates the call with a new room name (`call-` and a UUID; set `ROOM_PREFIX` to change the start). In Redis this is one Lua script, so two people calling each other at the same moment get one call.
2. **Ringing.** Both pages ask `GET /api/call` once a second. Sam's page learns that a call is ringing and shows `IncomingCall`. Nobody answering for 30 seconds makes it a missed call. The same requests tell the server that both people are still there: a call where one of them stops asking for 20 seconds (the page was closed) ends. Asking once a second works on Vercel, where a request cannot hold a connection open; a Nitro WebSocket would need a long-running server.
3. **Answering.** Accept tells the server, and only Sam can answer a call to Sam. Then both pages show `VideoCall`, which asks `POST /api/token` for a token. The server mints one only for the two people in the call, only after it was answered, for that call's room, with the person's own identity. The browser never picks a room or an identity.
4. **Moderation.** The token turns moderation on for both. When purpleUMe flags a video, the SDK blurs it or shows black, for the other person and in your own preview, and `VideoCall` puts "Video hidden by moderation" over it. While your account's moderation is paused, `VideoCall` says that video is not being checked.
5. **Hanging up.** Hang up leaves the room and tells the server. The other page sees the person leave the room, and the server's answer says why the call ended.
6. **Report.** The browser sends only the call's id. The server takes the other person from the call it stored, blocks the two from calling each other, and removes that person from the room with `participants.remove(..., { ban: true })`. The reporter's page leaves afterwards; the other page shows that it was removed.
7. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes the flagged person with `ban: true` and closes the room, which ends the call for both. `moderation.paused` and `moderation.resumed` go to the log.
8. **Limits.** Every endpoint counts requests per user and per IP address.

The SDK's `Room` changes in place, so `VideoCall.vue` keeps it in a `shallowRef` and counts its events in a `version` ref that a `computed` reads; Vue never wraps the SDK's objects in proxies. The server renders the sign-in and the page around the call; `Phone.client.vue` and the call screens load in the browser.

## Put it in your app

Copy `IncomingCall.vue`, `OutgoingCall.vue`, `VideoCall.vue`, `CallAvatar.vue`, `CallMedia.vue` and `call.css` from [`app/components/`](app/components/) into your Vue or Nuxt app, and install the SDK:

```sh
npm install @purpleume/rtc@0.1.0-beta.4
```

In Nuxt, show them from a client-only component (a `.client.vue` file, or inside `<ClientOnly>`): the camera exists only in the browser. Outside Nuxt, import `CallAvatar` and `CallMedia` where the other components use them. Change the words and the colours as you like; every class starts with `dc-`.

```vue
<IncomingCall caller-name="Alex" :photo-url="alex.photo" @accept="accept" @decline="decline" />
<OutgoingCall callee-name="Sam" @cancel="cancel" />
<VideoCall
  peer-name="Sam"
  :get-token="() => fetchTokenForCall(callId)"
  :on-report="() => reportOnServer(callId)"
  @hang-up="tellServerTheCallEnded(callId)"
  @ended="(end) => showWhy(end.kind)"
/>
```

`getToken` asks your server (see below); `onReport` is awaited, and the component leaves the room when it is done; `ended` gives `peer_left`, `peer_removed`, `removed` or `failed`. `VideoCall` joins when it is mounted and leaves when it is unmounted, so your app ends a call by no longer showing it.

The server side is yours, because it depends on your users and your matching. Use the files in [`server/`](server/) as a model:

- **Sign-in.** Replace [`server/lib/session.ts`](server/lib/session.ts) with your own session check. The identity in the token is your user id.
- **Who may call whom.** Replace `areMatched` in [`server/lib/users.ts`](server/lib/users.ts) with a look-up in your matches.
- **Ringing.** Your app may already reach a user's phone or browser with push notifications or a WebSocket; use that instead of asking once a second, and keep the server as the only place where a call's state changes.
- **The call's state.** Keep calls where your other data is, or use the stores here. The room name must be new for every call and come from your server.
- **The token.** Mint it only for the two people in an answered call, with the grants written out, `ttl: 600` and `moderation: true`, as in [`server/lib/tokens.ts`](server/lib/tokens.ts). Your API key secret stays on the server.
- **Reports.** Remove the reported person with `participants.remove(room, identity, { ban: true })`, and store the report for review.

The same server works for a mobile app: the [React Native SDK](https://purpleume.com/docs/react-native-sdk/) joins the same rooms with the same tokens.

## Deploy it

- **Vercel.** The button above. Nuxt builds for Vercel by itself there, and each request can run in a new instance, so the calls must be in Redis: the application refuses to start a call on Vercel without it.
- **Render, or any container host.** The [`Dockerfile`](Dockerfile) builds the Node.js server and runs it as user `node` on `$PORT` (8080 by default); `GET /healthz` answers 200. On Render: New > Blueprint, pick your copy of this repository, and set the Blueprint path to `dating-call-nuxt/render.yaml`. One instance keeps the calls in memory; to run more, set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Add its signing secret (`whsec_...`) to the project's environment variables as `PURPLEUME_WEBHOOK_SECRET`, and deploy again.

The route reads the body with `readRawBody`, not `readBody`, because the signature covers the exact bytes. It handles each event id once (deliveries can repeat) and accepts event types it does not know.

## Before you go live

This example shows the mechanics. Letting people meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your users' age as the law where you operate requires. The demo has no age check at all.
- **Your sign-in.** The demo's sign-in lets anyone be anyone. Replace it before real people use the app.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log, and the block lasts 30 days in the store; your app may unmatch the two for good.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and no call is ended by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and calls go on with sound only. `VideoCall` shows a notice meanwhile. For people who do not know each other, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example ends the call on any flag. Change [`server/lib/moderation.ts`](server/lib/moderation.ts) if your service needs a different rule, for example only for the `block` action, or a warning first.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of calls cannot run up your bill.
- **IP addresses.** On Vercel and Render the client's address comes from the platform's `X-Forwarded-For`. Behind your own proxy, make sure it sets `X-Forwarded-For` and that clients cannot set it themselves.
- **The secret.** The secrets are in the private part of `runtimeConfig` in [`nuxt.config.ts`](nuxt.config.ts), which only server code can read. Do not put them under `public`, and do not give them a name that starts with `NUXT_PUBLIC_`: Nuxt sends those values to the browser.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| `Add an Upstash Redis database` | On Vercel the calls need Redis: add Upstash under Storage in the project, and deploy again |
| The other window does not ring | Both windows must be signed in as different people, and must not share the cookie: use a private window |
| `... is in another call, or you are` | One of the two has a call that is not over. It ends 20 seconds after its page was closed |
| `You cannot call ...` | One of the two reported the other. Restart the server to clear it on your computer |
| `ROOM_PREFIX may hold only ...` | Use lowercase letters, digits and hyphens, at most 40 |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this app reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the in-memory store (ringing, answering, missed and lost calls, busy, blocks, webhook event ids, the request limits, room names), the tokens, Report and the webhook with a stand-in for purpleUMe's REST API (signature, a changed body, repeated deliveries), and the API routes over HTTP on a built copy of the application. They need no purpleUMe account. `npm run typecheck` checks the types of the pages and the server routes.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/), [server SDKs](https://purpleume.com/docs/server-sdks/).
