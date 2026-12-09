# Video call for a dating app (Ruby on Rails)

The [dating-call](../dating-call/) example written as a Ruby on Rails application. A one-to-one video call to drop into a dating app, or any app that matches people: an incoming-call screen with Accept and Decline, the call itself with your own preview, mute and camera buttons, Hang up and Report. purpleUMe checks every video and blurs or hides what it flags, and the call screen says so. The server decides who may call whom: only the two people in a call get a token for its room.

The original builds the call screens as React components; here the page is an ERB view with a small script that uses [`@purpleume/rtc`](https://purpleume.com/docs/web-sdk/) directly, loaded through Rails' import map, without a bundler. Around it is a small Rails app with two made-up users, Alex and Sam, that shows what your server has to do. purpleUMe has no Ruby SDK, so the app signs connection tokens itself with Ruby's `openssl` and calls the REST API with `Net::HTTP`.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The pages, the endpoints the page calls, the webhook and `GET /healthz` |
| [`app/models/call_store.rb`](app/models/call_store.rb), [`app/models/call.rb`](app/models/call.rb) | The calls in `Rails.cache`: ringing, answering, ending, missed and lost calls, blocks, under one lock |
| [`app/controllers/calls_controller.rb`](app/controllers/calls_controller.rb) | Start a call, ask about it (which is also how it rings), answer it, end it (cancel, decline, hang up) |
| [`app/models/call_tokens.rb`](app/models/call_tokens.rb), [`app/controllers/tokens_controller.rb`](app/controllers/tokens_controller.rb) | A token for the room of a call, only for the two people in it and only once it is answered |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb) | Signs connection tokens locally (Ed25519 with OpenSSL 3), the same code as in [token-without-sdk](../token-without-sdk/) |
| [`lib/purpleume_api.rb`](lib/purpleume_api.rb) | The two REST calls: remove a participant (with a ban) and close a room |
| [`lib/purpleume_webhook.rb`](lib/purpleume_webhook.rb), [`app/controllers/purpleume_webhooks_controller.rb`](app/controllers/purpleume_webhooks_controller.rb) | Checks the `Purpleume-Signature` header on the raw body; ends the call when moderation flags a video (optional) |
| [`app/controllers/reports_controller.rb`](app/controllers/reports_controller.rb) | Removes the other person from the call with a ban and keeps the two from calling each other |
| [`app/models/members.rb`](app/models/members.rb), [`app/controllers/concerns/signed_in.rb`](app/controllers/concerns/signed_in.rb) | Stand-ins for your users, your matches and your sign-in, and the per-user rate limits |
| [`app/views/sessions/`](app/views/sessions/), [`app/javascript/phone.js`](app/javascript/phone.js) | The pages: sign-in, then your matches, the incoming and outgoing call, and the call with Mute, Camera off, Hang up and Report |
| [`config/importmap.rb`](config/importmap.rb), [`vendor/javascript/@purpleume--rtc.js`](vendor/javascript/@purpleume--rtc.js) | The import map, and `@purpleume/rtc` 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports |
| [`test/`](test/) | Minitest: tokens against the SDK test vectors, webhook signatures against the SDK vectors, the calls and the endpoints |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container (Puma), the Render Blueprint with Redis, the Railway settings, and the checks CI runs |

## Run it

You need Ruby 3.3 or later with OpenSSL 3, and a purpleUMe account. No database, no Node.js.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/dating-call-rails
   bundle install
   cp .env.example .env             # then put the secret in it
   ```

3. Load `.env` into your shell and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

4. Open http://localhost:3000 in a normal window and sign in as Alex. Open it again in a private window and sign in as Sam. As Alex, press Video call next to Sam; Sam's window rings. Accept, and you are in a call.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the session cookie, so they are the same person.

Without `REDIS_URL`, the calls live in the memory of the one `bin/rails server` process, which is enough on your computer.

## How it works

1. **Calling.** Alex presses Video call. `CallsController#create` checks that Alex and Sam are matched, and `CallStore#start` checks that neither is already in a call and that neither has blocked the other, then creates the call with a new room name (`call-<uuid>`, or `ROOM_PREFIX` instead of `call`). `CallStore` changes calls only while it holds a lock: a cache entry written with `unless_exist: true`, which is `SET NX` on Redis, so every Puma process and server shares it. Two people calling each other at the same moment get one call.
2. **Ringing.** Both pages ask `GET /api/call` once a second. Sam's page learns that a call is ringing and shows Accept and Decline. Nobody answering for 30 seconds makes it a missed call. The same requests tell the server that both people are still there: a call where one of them stops asking for 20 seconds (the page was closed) ends. `Call#expiry` works this out whenever a call is read, so no job or timer is needed.
3. **Answering.** Accept tells the server, and only Sam can answer a call to Sam. Then both pages ask `POST /api/token` and join the room with `Room.connect(token, { getToken })`. `CallTokens.for_call` mints a token only for the two people in the call, only after it was answered, for that call's room, with the person's own identity, for ten minutes, with `publish`, `subscribe`, `sources: ["camera", "microphone"]`, `message: false` and `moderation: true`. The browser never picks a room or an identity.
4. **The token without an SDK.** [`lib/purpleume_token.rb`](lib/purpleume_token.rb) follows the [concepts page](https://purpleume.com/docs/concepts/): the key id from the secret, the Ed25519 seed from two HMAC-SHA256 steps, the header and claims written as JSON by hand, the Ed25519 signature from OpenSSL. The tests check it against the purpleUMe SDKs' test vectors, byte for byte. No request goes to purpleUMe to mint a token.
5. **Moderation.** The token turns moderation on for both. When purpleUMe flags a video, the SDK blurs it or shows black, for the other person and in your own preview, and the page puts "Video hidden by moderation" over it. While your account's moderation is paused, the page says that video is not being checked.
6. **Hanging up.** Hang up leaves the room and tells the server. The other page sees the person leave the room, and the server's answer says why the call ended. Closing the page sends the same request with `navigator.sendBeacon`.
7. **Report.** The browser sends only the call's id. `ReportsController` takes the other person from the call it stored, blocks the two from calling each other for 30 days, and removes that person from the room with `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`. The reporter's page leaves afterwards; the other page shows that it was removed.
8. **CSRF.** The endpoints under `/api` keep Rails' CSRF protection: the layout writes the token with `csrf_meta_tags`, and the page sends it in the `X-CSRF-Token` header (in the body for the beacon). The webhook is the only route without it; its signature is checked instead.
9. **Limits.** Rails 8's `rate_limit` counts requests per signed-in user in `Rails.cache`: polling, calling, tokens and reports each have their own limit.

## Put it in your app

- **Sign-in.** Replace the `SignedIn` concern with your own authentication (`bin/rails generate authentication`, Devise), and take the user id from `Current.user`. The identity in the token is your user id.
- **Who may call whom.** Replace `Members.matched?` with a look-up in your matches table, or a policy.
- **Ringing.** Your app may already reach a user's browser or phone with Action Cable or push notifications; broadcast the call's state with them instead of asking once a second, and keep `CallStore` as the only place where a call's state changes.
- **The call's state.** Keep calls in an Active Record model if you want a history, or use the cache as here. The room name must be new for every call and come from your server.
- **The token.** Mint it only for the two people in an answered call, with the grants written out, `ttl: 600` and `moderation: true`, as in [`call_tokens.rb`](app/models/call_tokens.rb). Your API key secret stays on the server.
- **Reports.** Remove the reported person with `?ban=true`, and store the report for review.

The same server works for a mobile app: the [React Native SDK](https://purpleume.com/docs/react-native-sdk/) joins the same rooms with the same tokens.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets (the CSS, the page's script and the SDK, fingerprinted in `public/assets`), and runs Puma as user `rails` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `dating-call-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, generates `SECRET_KEY_BASE`, sets `TRUST_PROXY=1`, and asks for `PURPLEUME_API_SECRET` and `PURPLEUME_WEBHOOK_SECRET` (leave the second empty until you set up webhooks).
- **Railway.** Create a service from this repository with the root directory `dating-call-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET`, `SECRET_KEY_BASE` (from `bin/rails secret`) and `TRUST_PROXY=1` in the service's variables. Give it a public domain.

The deployed demo keeps the made-up sign-in, so anyone with the address can be Alex or Sam.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

`PurpleumeWebhooksController` skips the CSRF check and verifies the signature over `request.raw_post`, the body exactly as it arrived, before it parses the JSON: `HMAC-SHA256(secret, "<t>.<raw body>")` against every `v1` in the header, in constant time, with `t` at most 5 minutes from the server's clock. Each event id is handled once (deliveries can repeat). A flagged person is removed with a ban and the room is closed with `DELETE /v1/rooms/{room}`, which ends the call for both. The controller accepts event types it does not know.

## Before you go live

This example shows the mechanics. Letting people meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your users' age as the law where you operate requires. The demo has no age check at all.
- **Your sign-in.** The demo's sign-in lets anyone be anyone. Replace it before real people use the app.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log, and the block lasts 30 days in the cache; your app may unmatch the two for good.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and no call is ended by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and calls go on with sound only. The page shows a notice meanwhile. For people who do not know each other, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example ends the call on any flag. Change [`PurpleumeWebhooksController`](app/controllers/purpleume_webhooks_controller.rb) if your service needs a different rule, for example only for the `block` action, or a warning first.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of calls cannot run up your bill.
- **Redis.** Set `REDIS_URL` as soon as more than one process serves the app (`WEB_CONCURRENCY`, several instances): the memory store is per process, so the calls, the lock and the rate limits would differ between them. Use a Redis that does not evict keys (`noeviction`).
- **Rate limits.** The limits count per signed-in user. Add a limit per IP address at your proxy, or with a second `rate_limit` keyed by `request.remote_ip`, if the sign-in is open to everyone.
- **The secret.** It stays in the server's environment, never in a page, a URL or the image.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env`, load it into your shell and restart, or add it to the service's environment variables |
| `Redis::CannotConnectError` in the log | `REDIS_URL` points to a Redis that is not running. Start it, or leave `REDIS_URL` empty on your computer |
| The other window does not ring | Both windows must be signed in as different people, and must not share the cookie: use a private window |
| `... is in another call, or you are` | One of the two has a call that is not over. It ends 20 seconds after its page was closed |
| `You cannot call ...` | One of the two reported the other. On your computer, restart the server to clear the memory store |
| `token: HTTP 422` or `ActionController::InvalidAuthenticityToken` | The CSRF token is stale: reload the page |
| The site redirects to `https://` on your computer | `TRUST_PROXY=1` is set: leave it empty outside Render and Railway |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this app reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests of the token signing (the SDK test vectors, byte for byte), of the webhook signature (the SDK vectors, another secret, a changed body, 5 minutes either way, a missing header), of the calls (ringing, answering, missed and lost calls, busy, blocks, two people calling each other at once), and of the endpoints (sign-in, calling only your matches, tokens only for the two people of an answered call with the room and identity from the server, the rate limit, Report, and the webhook with repeated and failed deliveries), with the cache in memory and a stand-in for purpleUMe's REST API. They need neither Redis nor a purpleUMe account. [`ci.sh`](ci.sh) runs the same.

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [concepts: tokens](https://purpleume.com/docs/concepts/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/), [REST API](https://purpleume.com/docs/api/).
