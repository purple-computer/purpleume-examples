# Group video meeting with Ruby on Rails

The [group-video-call](../group-video-call) meeting app written as a Rails application. Someone creates a meeting link, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. It needs no database and no Node.js build: the page's scripts and the browser SDK, [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), load through Rails' import map. There is no purpleUMe SDK for Ruby, so the server signs connection tokens itself, with the steps of [token-without-sdk](../token-without-sdk).

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`config/routes.rb`](config/routes.rb) | `GET /`, `POST /meetings`, the meeting page `/m/:id`, `POST /m/:id/join`, `POST /m/:id/token` and `GET /healthz` |
| [`app/controllers/meetings_controller.rb`](app/controllers/meetings_controller.rb) | The host passcode, the attendee cookie and the token with its grants |
| [`app/models/meeting.rb`](app/models/meeting.rb) | Meeting ids (a random part and a MAC of it) and their rooms |
| [`lib/purpleume_token.rb`](lib/purpleume_token.rb) | Local signing of connection tokens with Ruby's `openssl`, copied from [token-without-sdk](../token-without-sdk/ruby/token.rb) |
| [`app/views/meetings/`](app/views/meetings/) | The form for a new meeting, and the meeting page: lobby, grid, presenter layout and controls |
| [`app/javascript/meeting.js`](app/javascript/meeting.js) | The lobby, the grid with pages, the presenter layout, mute, camera, screen share, device menus, leave and the active speaker meters |
| [`app/javascript/layout.js`](app/javascript/layout.js), [`app/javascript/speaker.js`](app/javascript/speaker.js) | Columns and pages of the grid, and the active speaker rules; the page and the tests import the same files |
| [`config/importmap.rb`](config/importmap.rb), [`vendor/javascript/@purpleume--rtc.js`](vendor/javascript/@purpleume--rtc.js) | The import map, and `@purpleume/rtc` 0.1.0-beta.4: the npm package's `dist/index.js` (Apache-2.0), one ES module without imports |
| [`test/`](test) | Tests of the token against the SDK test vectors, of meeting ids, of the routes, and of the grid and the active speaker |
| [`Dockerfile`](Dockerfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json), [`ci.sh`](ci.sh) | The container, the Render Blueprint, the Railway settings and the checks CI runs |

## Run it

You need Ruby 3.3 or later and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the gems and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-rails
   bundle install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, choose a passcode of 12 or more characters for `HOST_PASSCODE`, then load the file and start the server:

   ```sh
   set -a; . ./.env; set +a
   bin/rails server
   ```

4. Open http://localhost:3000, type the passcode and press **New meeting**. The meeting page shows the link to send; type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back.

### On Render

In the Render dashboard, choose **New > Blueprint**, connect your copy of this repository and set the Blueprint path to `group-video-call-rails/render.yaml`. Render asks for the API key secret and the host passcode, generates `SECRET_KEY_BASE`, builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`.

### On Railway

Create a service from this repository with the root directory `group-video-call-rails`. [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET`, `HOST_PASSCODE`, `SECRET_KEY_BASE` (from `bin/rails secret`) and `TRUST_PROXY=1` in the service's variables, and give it a public domain.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link is a 404 on the page and on the routes.
2. **Who joins.** Anyone with the link enters a name. `POST /m/:id/join` makes a random identity and keeps it with the meeting id and the name in `cookies.encrypted[:attendee]`, which Rails encrypts and signs with `secret_key_base`. The browser never picks a room or an identity.
3. **The token.** `POST /m/:id/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `PurpleumeToken.mint_token`: `sources: ["camera", "microphone", "screen"]`, `message: false`, valid for ten minutes. The page calls it to join, and passes the same function as `getToken`, which the SDK calls when a reconnect needs a fresh token.
4. **Signing without an SDK.** [`lib/purpleume_token.rb`](lib/purpleume_token.rb) follows the four steps of the [concepts page](https://purpleume.com/docs/concepts/): the key id from the secret, the Ed25519 seed from two HMAC-SHA256, the header and claims written as JSON by hand, and the Ed25519 signature from OpenSSL. The tests sign the claims of the SDK test vectors and expect the SDKs' tokens byte for byte.
5. **CSRF stays on.** The form for a new meeting carries Rails' authenticity token, and the meeting page sends the token from `csrf_meta_tags` in the `X-CSRF-Token` header with each `fetch`. A request without it gets 422.
6. **The page without a bundler.** `javascript_importmap_tags "meeting"` loads `app/javascript/meeting.js`, which imports `@purpleume/rtc`, `layout` and `speaker` by the names pinned in [`config/importmap.rb`](config/importmap.rb). Propshaft serves them with fingerprints.
7. **The lobby.** Before joining, the page previews the camera with `getUserMedia` and lists the devices. After `Room.connect`, the chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })`. In the call, the `devicesChanged` event refreshes the device menus when a headset or webcam is plugged in or removed; choosing another device unpublishes the track and publishes it again from the new one.
8. **The grid.** The page draws everyone, you first, from `room.localParticipant` and `room.remoteParticipants`, again on each participant and track event. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Cameras use simulcast, so each viewer receives the layer that fits its bandwidth. Microphones play from hidden audio elements made with `track.attach()`.
9. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`app/javascript/speaker.js`](app/javascript/speaker.js) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
10. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
11. **Connection.** Each tile has a dot from `connectionQuality`. While the SDK restores a lost connection (`reconnecting`) the page shows a banner, and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts (Rails' authentication generator, or the one you have): signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token action.
- **SECRET_KEY_BASE.** Set your own (`bin/rails secret`); Render's Blueprint generates one. Changing it signs everyone out of their meetings: they enter their name again.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Limits.** Add a rate limit (`rate_limit` in the controller, or your proxy) on `POST /meetings` if it is reachable from the internet, and set a spending limit in the dashboard.
- **Proxies.** Set `TRUST_PROXY=1` only behind a proxy that ends HTTPS and writes `X-Forwarded-Proto` itself, as Render's and Railway's do; then the cookie is marked `Secure` and plain http is redirected.
- **HTTPS.** Browsers allow the camera, the microphone and screen sharing only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET on the server` | Put the secret in `.env`, load it again and restart, or add it to the service's variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `No such meeting.` | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `The server answered 422.` | The CSRF check failed: reload the meeting page. On a custom domain behind a proxy, check that it passes `X-Forwarded-Proto` |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
bash ci.sh
```

runs `bundle install`, the Rails tests and the Node.js tests: the token signing against the SDK test vectors; meeting ids (a changed or made-up id names no room); the routes with the CSRF check on (the host passcode, the name, the token's room, identity, lifetime and grants, and no token without the cookie, with a changed cookie, with the cookie of another meeting or without the CSRF token); and, with `node --test`, the grid's columns and pages and the active speaker rules. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [concepts: tokens and grants](https://purpleume.com/docs/concepts/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
