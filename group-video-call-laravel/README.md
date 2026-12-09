# Group video meeting in Laravel

The [group-video-call](../group-video-call/) example written as a Laravel application. Someone creates a meeting link with the host passcode, people open it, pick a camera and microphone in a lobby, and join a grid that changes its columns as people come and go. The person talking gets a highlighted tile, and anyone can share a screen, which takes the large area with the cameras in a strip beside it. A controller mints tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk); the page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), bundled by Vite. It needs no database.

**On the Pro plan, the free allowance and the beta credit cover about 345 hours of four-person meetings a month during the beta** (720p, video not moderated), and the free allowance alone about 170 hours after it. Each participant counts, so larger meetings use more minutes. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php), [`routes/web.php`](routes/web.php) | The endpoints the pages call, and the two pages |
| [`app/Http/Controllers/MeetingController.php`](app/Http/Controllers/MeetingController.php) | `POST /api/meetings` (the host passcode makes a meeting id), `POST /api/meetings/{id}/join` (the name; the server makes the identity and keeps it in a signed cookie), `POST /api/meetings/{id}/token` and the meeting page |
| [`app/Services/Meetings.php`](app/Services/Meetings.php) | Meeting ids (a random part and a MAC of it, so only this server can make valid links) and the signed attendee cookie |
| [`app/Providers/AppServiceProvider.php`](app/Providers/AppServiceProvider.php) | The SDK's `AccessToken` from the API key secret, and the rate limit of the passcode |
| [`resources/views/meeting.blade.php`](resources/views/meeting.blade.php), [`resources/js/meeting.js`](resources/js/meeting.js) | The lobby preview and device lists, the grid with pages, the presenter layout, mute, camera, screen share, device menus and leave |
| [`resources/js/speaker.js`](resources/js/speaker.js), [`resources/js/layout.js`](resources/js/layout.js) | The active speaker (Web Audio levels, smoothed, with a short delay before the highlight moves), and the grid's columns and pages |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/) and Node.js 20.19 or later.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/group-video-call-laravel
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose a passcode of 12 or more characters for `HOST_PASSCODE`. Start the application with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker:

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

4. Open http://localhost:8000, type the passcode and press **New meeting**. Open the link, type a name and press **Join**.
5. Open the same link in a private window (or another browser) and join with another name. Talk, and the tile of the person talking gets a green border. Press **Share screen** in one window: the other shows the screen large and the cameras beside it.

Use headphones or mute the speakers, or the windows will feed back.

The application needs no database and no `APP_KEY`: it has no sessions, and the meetings live in their links.

## How it works

1. **Meeting links without a database.** A meeting id is ten random characters and a MAC of them, made with a key derived from your API key secret. The room is `meet-<random part>`. Only this server can make an id that passes the check, so a made-up link is a 404 on the page and on the token route. The passcode route has a named rate limiter (`throttle:passcode`, ten tries per address in ten minutes).
2. **Who joins.** Anyone with the link enters a name. `POST /api/meetings/{id}/join` makes a random identity and keeps it with the meeting id and the name in a signed, HTTP-only, `SameSite=Lax` cookie. The browser never picks a room or an identity.
3. **The token.** `POST /api/meetings/{id}/token` checks the meeting id and that the cookie is for this meeting, then signs a token locally with `$tokens->mint(room: ..., identity: ..., name: ..., ttl: 600, grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false))`. The page calls it to join, and passes the same function as `getToken` to `Room.connect`, which the SDK calls when a reconnect needs a fresh token.
4. **The page.** The Blade views load their scripts with `@vite`; Vite bundles `@purpleume/rtc` into them. The routes under `/api` have no sessions or CSRF tokens: the cookie is signed, and `SameSite=Lax` keeps other sites from posting with it.
5. **The lobby.** Before joining, the page previews the camera with `getUserMedia` and lists the devices. After `Room.connect`, the chosen ids go to `publishCamera({ deviceId })` and `publishMicrophone({ deviceId })`. In the call, the `devicesChanged` event refreshes the device menus when a headset or webcam is plugged in or removed; choosing another device unpublishes the track and publishes it again from the new one.
6. **The grid.** The page draws everyone, you first, from `room.localParticipant` and `room.remoteParticipants`, again on each participant and track event. The grid has `ceil(sqrt(n))` columns and nine tiles per page, with buttons for the next pages. Cameras use simulcast, so each viewer receives the layer that fits its bandwidth. Microphones play from hidden audio elements made with `track.attach()`.
7. **The active speaker.** purpleUMe does not compute it: the page does. Every unmuted microphone track, yours too, goes into a Web Audio `AnalyserNode`. A few times a second the page reads the levels, and [`speaker.js`](resources/js/speaker.js) smooths them, ignores levels below a threshold, waits 0.6 seconds before moving the highlight to a new voice, and keeps it 1.5 seconds through a pause.
8. **Screen share.** **Share screen** calls `publishScreen()` from the click, which opens the browser's picker. While a screen track is in the room, everyone gets the presenter layout. The button is disabled for others while someone shares; when the presenter stops from the browser's own bar, the SDK unpublishes the track and the grid comes back.
9. **Connection.** Each tile has a dot from `connectionQuality`. While the SDK restores a lost connection (`reconnecting`) the page shows a banner, and `limit_exceeded` (the room is full for your plan) becomes a sentence instead of a code.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages' scripts with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `group-video-call-laravel/render.yaml`. Render asks for `PURPLEUME_API_SECRET` and `HOST_PASSCODE`, builds the Dockerfile and checks `/healthz`.
- **Railway.** Create a service from this repository with the root directory `group-video-call-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set `PURPLEUME_API_SECRET` and `HOST_PASSCODE` in the service's variables, and give it a public domain.

## Before you go live

- **Your sign-in.** Replace the host passcode with your accounts (one of Laravel's starter kits, for example): signed-in users create meetings, and you may want to require sign-in to join as well. Keep the rule that the server makes the room and the identity.
- **Meeting links last.** A meeting id stays valid until you change the API key: anyone with an old link can join a new meeting in the same room. If links should expire or be revoked, keep meetings in your database and check them in the token route.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Screen share audio.** The shared screen is sent without its sound. To play a video with sound, play it on your microphone or send a link.
- **Limits.** The passcode's rate limit counts in Laravel's `file` cache, per server. With several servers, use Redis (`CACHE_STORE=redis`). Set a spending limit in the dashboard.
- **Proxies.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` and `X-Forwarded-Proto` from any address, because on Render and Railway the application is reachable only through their proxy; then the cookie is marked `Secure`. Behind your own proxy, list its address in `trustProxies` instead.
- **HTTPS.** Browsers allow the camera, the microphone and screen sharing only on `https://` pages and on `localhost`.
- **The secrets.** They stay in the server's environment. Do not give them a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set HOST_PASSCODE to at least 12 characters` | Add a passcode of 12 or more characters in the same place |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| `No such meeting.` | The link is incomplete, or it was made with another API key |
| `enter your name for this meeting` | The browser joined another meeting since; reload the page and join again |
| `This meeting is full` | The room is full for your plan. See Room size above |
| `device_permission_denied` | Allow the camera and microphone (and screen sharing) for the site in the browser |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
npm install
npm test
```

`php artisan test` runs the tests of meeting ids (a changed or made-up id names no room), of the signed cookie, and of the routes: the host passcode and its rate limit, the name, the token's room, identity, name, lifetime and grants, and no token without the cookie, with a forged cookie or with the cookie of another meeting. `npm test` runs the tests of the grid's columns and pages and of the active speaker rules. No request goes to purpleUMe.

More: [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [simulcast](https://purpleume.com/docs/simulcast/), [reconnection](https://purpleume.com/docs/reconnection/).
