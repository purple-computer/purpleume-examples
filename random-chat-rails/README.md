# Random video chat with moderation (Rails)

The [random-chat](../random-chat/) example written as a Ruby on Rails application. Strangers are paired one to one for a video call, with text chat, a Next button and a Report button. purpleUMe checks every video and blurs or hides what it flags; this application removes whoever is flagged or reported and keeps them out of matching for a day.

**On the Pro plan, the free allowance and the beta credit cover about 74 hours of these calls a month during the beta** (two people, video moderated for both), and the free allowance alone about 37 hours after it. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each camera: about 30 minutes or 5 hours of these calls. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

Ruby has no purpleUMe SDK. This application signs its tokens itself, following the steps on the [concepts page](https://purpleume.com/docs/concepts/), and calls the REST API with `Net::HTTP`. The tests check the signing against the SDKs' test vectors.

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | The page, `GET /healthz`, and the endpoints the page calls under `/api` |
| [`app/models/matchmaker.rb`](app/models/matchmaker.rb) | The queue in `Rails.cache`: pairing under one lock, Next, bans |
| [`app/controllers/api/matches_controller.rb`](app/controllers/api/matches_controller.rb) | Puts the visitor in the queue, and answers with a token once they are paired; leaving |
| [`app/controllers/api/reports_controller.rb`](app/controllers/api/reports_controller.rb) | Removes the person the visitor is talking to, and bans them from matching |
| [`app/controllers/api/webhooks_controller.rb`](app/controllers/api/webhooks_controller.rb) | Removes and bans whoever moderation flags (optional) |
| [`app/controllers/concerns/visitor_identity.rb`](app/controllers/concerns/visitor_identity.rb) | The visitor's cookie and the identity made from it |
| [`lib/purpleume/token.rb`](lib/purpleume/token.rb), [`lib/purpleume/client.rb`](lib/purpleume/client.rb), [`lib/purpleume/webhook.rb`](lib/purpleume/webhook.rb) | The token signed with Ruby's `openssl` (Ed25519), the REST calls, and the webhook signature |
| [`app/views/pages/chat.html.erb`](app/views/pages/chat.html.erb), [`app/javascript/application.js`](app/javascript/application.js) | The page: searching, the call, Next, Report and the text chat, with `@purpleume/rtc` pinned by importmap |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with Puma, and the settings for Render (with Redis) and Railway |

## Run it

You need a purpleUMe account and Ruby 3.3 or later with Bundler. Redis is optional on your computer.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file and put the secret in it as `PURPLEUME_API_SECRET`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/random-chat-rails
   cp .env.example .env
   ```

3. Install the gems and start the server:

   ```sh
   bundle install
   bin/rails server
   ```

4. Open http://localhost:3000 in a normal window and in a private window, accept the rules in both, and press Start. The two are paired. Open a third window (another browser, or another private window profile) to see Next pair you with someone new.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

The application needs no database and no build step for the page: importmap serves `@purpleume/rtc` from [`vendor/javascript`](vendor/javascript). Without `REDIS_URL` the queue lives in the memory of the one server process.

## How it works

1. **Matching.** The page posts to `/api/match` once a second. The first person waits; the next one is paired with them, and the server makes a new room name for the two of them. Both get a token for that room and nothing else. `Matchmaker` changes the queue only while it holds a lock, a `Rails.cache.write(..., unless_exist: true)` that Redis turns into `SET NX` and shares between every server process, so two people arriving at the same moment never end up in a room of three.
2. **Identity.** The `VisitorIdentity` concern gives each visitor a random id in an HttpOnly, `SameSite=Lax` cookie. The server decides the room and the identity; the browser never sends either. The identity is an HMAC of the cookie value, not the value itself: the other person sees the identity, and the cookie value would let them act as you.
3. **The token.** [`CallToken`](app/models/call_token.rb) calls `Purpleume::Token.mint` with the room, the identity, `ttl: 600`, grants for the camera, the microphone and messages, and `moderation: true`. The token is an EdDSA JWT signed with a key derived from the API key secret, on this server and without a request to purpleUMe.
4. **Next.** The page leaves the room, tells `/api/leave`, and searches again. When the other person leaves, the page searches again by itself. Two people who just talked are not paired again for five minutes.
5. **Moderation.** The token turns moderation on for both participants. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
6. **Report.** The server already knows who the visitor is talking to, so the browser sends nothing. [`Removal`](app/models/removal.rb) bans that person from matching for a day (by id, and by IP address when it is known), then removes them from the room with `DELETE /v1/rooms/{room}/participants/{identity}?ban=true`.
7. **Webhook.** With a webhook endpoint set up, a `moderation.flagged` event removes and bans the flagged person in the same way, without waiting for a report. `moderation.paused` and `moderation.resumed` go to the log.
8. **Limits.** Rails' `rate_limit` counts requests per visitor and per IP address in `Rails.cache`, so one client cannot drain the queue or your allowance.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the gems without the development ones, precompiles the assets, and runs Puma as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `random-chat-rails/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `PURPLEUME_WEBHOOK_SECRET` (leave the second empty until you set up webhooks).
- **Railway.** Create a service from this repository with the root directory `random-chat-rails`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}` and `PURPLEUME_API_SECRET` in the service's variables. Give it a public domain.

## Webhooks (optional)

Without them, flagged video is still blurred or hidden, and people can still report each other.

1. Deploy the application, so that it has a public `https://` address.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/api/webhooks/purpleume` and the event `moderation.flagged`. Add `moderation.paused` and `moderation.resumed` to see in the log when moderation stops and starts again.
3. Set its signing secret (`whsec_...`) as `PURPLEUME_WEBHOOK_SECRET` in the service's environment, and deploy again.

The controller inherits from `ActionController::API`, which has no CSRF check, and verifies the signature over `request.raw_post`, the body exactly as it arrived.

## Before you go live

This example shows the mechanics. Running a service where strangers meet on camera is your responsibility:

- **Terms and age.** Write terms of use and check your visitors' age as the law where you operate requires. The checkbox on the first page is a placeholder.
- **Reports.** Keep reports in a database, review them, and answer appeals. Here they only go to the log.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is flagged and nobody is removed by the webhook. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes. The page shows a notice meanwhile. For strangers on camera, set the fail mode to `closed`, or move to a paid plan, which has no monthly limit.
- **Your rule for flagged video.** This example removes anyone who is flagged. Change [`WebhooksController`](app/controllers/api/webhooks_controller.rb) if your service needs a different rule, for example only for the `block` action.
- **Spending limit.** Set a spending limit in the dashboard, so that a burst of visitors cannot run up your bill.
- **Redis.** Set `REDIS_URL` in production. Without it the queue, its lock and the rate limits stay in one process, and a second process or server would keep its own queue. One lock covers the whole queue; for very busy sites, shard the queue (by language or region, for example) so that each shard has its own lock.
- **IP addresses.** `request.remote_ip` trusts the `X-Forwarded-For` of the platform's proxy. Behind your own proxy, add its address to `config.action_dispatch.trusted_proxies`.
- **The secret.** It stays in the server's environment and is never written into the page.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `PURPLEUME_API_SECRET is not an API key secret` in the log | Copy the whole secret, starting with `pum_sk_` |
| `Connection refused - connect(2) for 127.0.0.1:6379` in the log | `REDIS_URL` points at a Redis that is not running. Start it, or remove `REDIS_URL` on your computer |
| Always "Looking for someone" | Nobody else is searching. Open a second window that does not share the cookie |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `You cannot be matched right now` | You were reported or flagged. The ban lasts a day; on your computer, restart the server (or clear Redis) to clear it |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `this site reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bundle install
bin/rails test
```

runs the tests of the token against the SDKs' test vectors, the webhook signature, the queue (pairing, Next, leaving, bans, the lock), the endpoints (tokens only for your own match, the rate limits), Report and the webhook, with the cache in memory and a stand-in for purpleUMe's REST API. They need neither Redis nor a purpleUMe account. [`ci.sh`](ci.sh) runs them, then builds the Docker image and checks `GET /healthz`.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [concepts](https://purpleume.com/docs/concepts/), [browser SDK](https://purpleume.com/docs/web-sdk/), [REST API](https://purpleume.com/docs/api/).
