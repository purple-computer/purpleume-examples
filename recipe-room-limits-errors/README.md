# Full rooms, limits and rate limits, in plain JavaScript

"Something went wrong" tells nobody what to do. This page turns each way purpleUMe can refuse or slow down a call into a message a person understands: **This room is full** when the room has as many people as it takes, a quiet retry with backoff when the service is busy, a wait when the page sent too many requests, and a neutral message when only the site's owner can fix it (the free allowance, the spending limit). During the call, `limitExceeded` and `rateLimited` show a banner and the call goes on. Every refusal carries a support code the user can quote. One HTML file with no build step, a small module with the words, and one function that hands out connection tokens.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fpurple-computer%2Fpurpleume-examples&root-directory=recipe-room-limits-errors&project-name=recipe-room-limits-errors&repository-name=recipe-room-limits-errors&env=PURPLEUME_API_SECRET&envDescription=The%20secret%20of%20a%20purpleUMe%20API%20key%20(pum_sk_...)&envLink=https%3A%2F%2Fdashboard.purpleume.com%2F)

The button copies this folder to your GitHub account and asks for one value: your API key secret. On Vercel, `public/` is served as static files and `api/token.js` runs as a function.

| File | What it does |
| --- | --- |
| [`public/limits.js`](public/limits.js) | The words and the timing: `joinFailure(err)` per error code, limit and reason, `backoffMs`, `limitBanner`, `rateLimitPauseMs`, `supportCode` |
| [`public/index.html`](public/index.html) | The page: `join()` catches the error of `Room.connect`, shows the refusal and retries where that can help; the `limitExceeded` and `rateLimited` listeners; the count from `room.limits` |
| [`api/token.js`](api/token.js) | `POST /api/token`: checks the room and the name, limits requests per IP address, and signs a token with `@purpleume/server` |
| [`server.mjs`](server.mjs) | For your computer and for Render: serves the page and calls the same function, with Node's own modules only |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml) | The container of `server.mjs` and the Render Blueprint |

## Run it

You need Node.js 20.6 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the one package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-room-limits-errors
   npm install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   npm run dev
   ```

4. Open http://localhost:3000 in two windows (one of them private), type a name in each and click **Join** in both. The status line says how many people are in the room and how many it takes, for example **2 of 10 in the room** on the Free plan. To see **This room is full**, join from more windows than the room takes; when one of them leaves, **Try again** gets the last one in. Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `recipe-room-limits-errors/render.yaml`. Render asks for `PURPLEUME_API_SECRET`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

## How it works

1. **A refused join is a `PurpleumeError`.** `Room.connect` rejects with an error that has a `code`, and for some codes a `limit` or a `reason`. `joinFailure(err)` in `limits.js` turns it into a title, a sentence and what the page does next:

   | `code` (and `limit` or `reason`) | Screen | Next |
   | --- | --- | --- |
   | `limit_exceeded`, `room_participants` | This room is full | **Try again** when someone has left; no automatic retry |
   | `limit_exceeded`, `project_participants` | Calls are busy right now | **Try again** |
   | `region_at_capacity` | The service is busy | Retries by itself: 1 s, 2 s, 4 s ... up to 5 times |
   | `rate_limited` | Too many attempts | **Try again** is disabled for `retryAfterMs` |
   | `forbidden`, `banned` | You cannot join this room | No **Try again** |
   | `limit_exceeded` with `free_allowance` or `spending_limit`; `forbidden` with `plan_resolution_limit`, `moderation_unavailable_in_region`, `free_allowance_exhausted` or `spending_limit`; `account_suspended`; `payment_method_required` | Calls are not available / Calls are paused | For the site's owner (`forOwner`): the page logs it, the user gets a neutral message |
   | `unauthorized`, `invalid_token` | Your session has expired | Reload |
   | `connection_failed`, `timeout` | Could not reach the call | Try again, or the network test |
   | anything else | Could not join, with the code | **Try again** |

2. **A full room is not retried by itself; a busy service is.** Retrying a full room only adds load and fails until someone leaves. `region_at_capacity` is temporary, so `join()` tries again with backoff and jitter (`backoffMs`).
3. **Limits during the call.** When a publish or a subscription goes over a limit of the session, the room fires `limitExceeded` with the `limit` (`publish_tracks`, `subscribe_tracks`, `video_resolution`, `video_bitrate`) and stays connected. The page shows a banner from `limitBanner` and does not end the call. A `publish*` call over a limit also rejects with `limit_exceeded`.
4. **Throttling during the call.** `rateLimited` means the server dropped requests because the page sent too many. The page disables **Mute** and **Camera off** for `retryAfterMs` (a second when the server gave none), then gives them back.
5. **The room's size.** After joining, `room.limits.maxParticipants` is the number of people this room takes, as the server sent it for your plan. The status line shows it next to the count, so a person can see the room filling up before it is full.
6. **The support code.** `supportCode(err)` writes the code, the limit or reason and the UTC time, for example `limit_exceeded/room_participants/20261209T101530Z`, under every refusal.
7. **The token.** `/api/token` makes a new identity (`guest-<uuid>`) and signs a token for the room `limits-<room>` that allows the camera and the microphone, with a "seat" for reconnecting as the same identity. Its own request limit answers 429, which the page shows as **Too many attempts**.

The SDK comes from jsDelivr through an import map, pinned to `@purpleume/rtc@0.1.0-beta.4` with its SHA-384 hash; see the [`vanilla-cdn`](../vanilla-cdn/) example for how to move to a new version.

## Before you go live

- **Errors for you, not for the user.** `forOwner` errors mean your project needs attention in the dashboard: the free allowance is used up, the spending limit is reached, or the plan does not allow what the token asks for. The page only logs them. Send them to your own logs or alerts, and also handle the `usage.free_tier_threshold` webhook on your server so you hear about the allowance before calls stop.
- **Room sizes.** Free rooms take 10 people, Pro 25 and Business 100. Read `room.limits.maxParticipants` instead of writing the number into your page, since limits can be raised per project.
- **Before they try.** To say "full" before someone joins, count the participants on your server with the REST API (`participants.list`) before you sign the token.
- **Who may get a token.** `/api/token` gives a token to anyone who opens the page, for any room name, within the request limit. Replace that with your sign-in: check the session in `api/token.js`, decide whether this user may enter this room, and take the identity from your user id.
- **New codes.** A newer server can send codes, reasons and limit names this page does not know. Keep the default branches.
- **The request limit.** It is counted in memory, per instance on Vercel. Add your platform's rate limiting or a shared store, and set a spending limit in the dashboard.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Create `.env` with the secret and restart, or add it to the project's environment variables |
| **Your session has expired** right away | Check that the secret is complete and that the key has not been revoked |
| **This room is full** | The room has as many people as your plan allows; wait for someone to leave, or use another room |
| **Too many attempts** | Wait a minute; each IP address gets 10 token requests a minute |
| **Calls are paused** or **Calls are not available** | Open the dashboard: the free allowance, the spending limit or the plan stopped the call. The browser console names the code |
| **Could not reach the call** | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
npm test
```

runs the tests of the words and timing (every code, limit and reason, the owner-only errors, backoff, the banners, the support code), of the token function (the identity and grants in the token, seats, the room and name checks, the request limit), and of `server.mjs` started with a made-up secret (the page, `/healthz`, nothing else from the folder, refused requests). No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [limits](https://purpleume.com/docs/concepts/), [server SDKs](https://purpleume.com/docs/server-sdks/).
