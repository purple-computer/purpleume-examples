# Tutoring with a shared whiteboard (Laravel)

The tutoring-whiteboard example written as a Laravel application. A tutor signs in, opens a lesson and sends the student a link. They see each other beside a whiteboard, and whatever one draws appears on the other's screen: pen, highlighter, eraser, five colours, pages, and a live pointer. Every finished stroke is one room message, so the board needs no realtime server of its own. Controllers decide who gets a token and mint it with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk); the page uses [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc) bundled by Vite.

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/web.php`](routes/web.php), [`routes/api.php`](routes/api.php) | The tutor's pages (behind the `tutor` middleware), the student link and page, sign-in, Open a lesson and the token route |
| [`app/Services/Lessons.php`](app/Services/Lessons.php) | The lessons, their student links and the students' browsers in Laravel's cache, for three hours |
| [`app/Http/Controllers/LessonController.php`](app/Http/Controllers/LessonController.php) | The pages, opening the student link, and the token route: the role from the tutor's cookie or the cookie the link set, and an identity that stays the same across reconnects |
| [`app/Services/LessonTokens.php`](app/Services/LessonTokens.php) | Tokens for the lesson's room with the PHP SDK, with the `message` grant |
| [`app/Http/Controllers/TutorController.php`](app/Http/Controllers/TutorController.php), [`app/Services/TutorSession.php`](app/Services/TutorSession.php) | The mock sign-in (one passcode and a signed cookie) and Open a lesson |
| [`resources/js/whiteboard.js`](resources/js/whiteboard.js) | The board: drawing on a canvas, sending each stroke when the pen is lifted, receiving the other side's strokes, the catch-up for a newcomer, the pointer, pages, Download PNG |
| [`resources/js/board.js`](resources/js/board.js) | The board as data: strokes with ids, cutting and packing them into messages under 4,096 bytes, checking what arrives, drawing a page |
| [`resources/js/lesson.js`](resources/js/lesson.js), [`resources/views/lesson.blade.php`](resources/views/lesson.blade.php) | Joining with `Room.connect(token, { getToken, messages: true })`, the two videos, Mute, Leave, and the board read-only while reconnecting |
| [`tests/`](tests), [`test/board.test.mjs`](test/board.test.mjs) | Tests of the sign-in, the links, the tokens (PHP) and of the board (Node.js) |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 22 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/tutoring-whiteboard-laravel
   cp .env.example .env
   ```

3. In `.env`, put the secret in `PURPLEUME_API_SECRET` and a passcode of 12 or more characters in `TUTOR_PASSCODE`.
4. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer:

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

5. Open http://localhost:8000, type your name and the passcode, sign in and click **Open a lesson**. Click **Join the lesson as the tutor**, and open the student link in a private window to join as the student. Use headphones or mute the speakers, or the two windows will feed back.
6. Draw in one window: the stroke appears in the other when you lift the pen. Move the mouse over the board to show your pointer, and click **New page**.

The application needs no database and no `APP_KEY`: it has no sessions, and the lessons live in Redis.

## How it works

1. **Lessons and roles.** **Open a lesson** creates a lesson with a new room name (`lesson-<12 hex digits>`) for the signed-in tutor; the room starts when the first of the two joins. The tutor's page shows the student link, `/join/<key>`, with a random key that the server looks up by its SHA-256. Lessons and links stop working after three hours.
2. **The student link.** `GET /join/<key>` gives the browser an `HttpOnly` cookie with a new random session and redirects to `/student/<room>`, so the key leaves the address bar. Each browser that opens the link gets a session of its own.
3. **Tokens.** Both pages post to `/api/lessons/<room>/token`. The page says which seat it asks for, and the server checks the cookie for that seat: the `tutor` role only for the signed-in tutor who opened the lesson, the `student` role only for a browser whose cookie came from this very lesson's link. The token is for that room, with `camera`, `microphone` and the `message` grant, and the role in its metadata. The identity starts with the role (`tutor-…`, `student-…`) and is derived from the cookie, so when the SDK asks for a new token while reconnecting (`getToken`), or the student reloads the page, the same person comes back.
4. **Strokes, not mouse moves.** While the pen is down, points are collected and drawn locally, skipping points closer than 3 units. When it is lifted, the stroke becomes one object, `{ id, page, tool, color, points }`, and goes out on the `board` topic. Points are whole numbers on a 1600 x 1000 board, so both screens draw the same picture at any size.
5. **Size.** A room message carries at most 4,096 bytes. `pack` puts as many strokes as fit under 3,800 bytes into one message, and `splitStroke` cuts a long stroke into pieces of 300 points that share their end points, so the line has no gaps.
6. **Receiving.** `decode` checks every field of what arrives (tools, the five colours, whole numbers on the board), because it comes from another browser. Strokes already on the board are skipped by id, so a stroke that arrives twice changes nothing.
7. **Catch-up.** Messages reach the people who are in the room at that moment. When messages open (the `messagesState` event), a newcomer sends `{"t":"hello"}` and the other side answers with the whole board and the current page, with `to` set to the newcomer and 80 ms between messages to stay within the room's rate. After a reconnect the question goes out again, and only the strokes that were missed are added. A student who reloads gets the board back this way while the tutor is in the lesson. A send that meets `not_connected` just after messages open is tried once more.
8. **The pointer.** Mouse positions go on the `pointer` topic at most ten times a second. Only the newest one is shown, and nothing stores them.
9. **Reconnecting.** While the room's state is `reconnecting`, the board is read-only and says so, so no stroke is drawn that the other side would not get.
10. **Pages, clear, download.** Page turns and clearing a page are messages too, so both sides follow. **Download PNG** saves the current page from the canvas.

## Deploy it

The [`Dockerfile`](Dockerfile) builds the pages with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `tutoring-whiteboard-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `TUTOR_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `tutoring-whiteboard-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `TUTOR_PASSCODE` in the service's variables. Give it a public domain.

## Before you go live

- **Who may join.** Any tutor with the passcode can open lessons, and anyone with the student link can join until it expires. Put the tutors behind your own login (for example one of Laravel's starter kits, in place of the `tutor` middleware), take the room name from your booking, and check in `token` that the student is the booking's student (for example a student account in place of the link).
- **Keeping the board.** The board lives in the two browsers. If the tutor and the student both leave, it is gone; to let the student review it later, post the strokes to a Laravel route from `whiteboard.js` (every minute and when leaving) and load them before the catch-up.
- **Expiry.** Lessons and links last three hours; people already in the lesson stay connected. Change `LESSON_SECONDS` in [`Lessons`](app/Services/Lessons.php) for longer lessons.
- **Room size.** One-to-one is a choice of this app, not a limit of the room: every browser that opens the student link can join. Your plan limits the people in one room (Free 10, Pro 25, Business 100).
- **Redis.** Keep `CACHE_STORE=redis`. The `file` store is not shared between servers, and the `array` store forgets everything after each request.
- **IP addresses.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` from any address, because on Render and Railway the application is reachable only through their proxy. Behind your own proxy, list its address in `trustProxies` instead. Set a spending limit in the dashboard as well.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set TUTOR_PASSCODE to at least 12 characters` | Set a passcode of 12 or more characters and restart |
| `This link is not a lesson of this server, or it has expired` | Open a new lesson; links last three hours |
| `open the link your tutor sent` | The student's page was opened without the link (or in another browser). Open the link again |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, or set `REDIS_URL` |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| Strokes do not arrive | Check that `Room.connect` has `messages: true` and that the token has the `message` grant |
| `not sent: rate_limited` in the console | Too many messages at once; the catch-up waits 80 ms between messages, keep it that way |
| The board is grey and says read-only | The connection is being restored; it comes back by itself |
| `too many requests, slow down` | One IP address asked for more than 30 tokens in a minute. Wait, or change the limit in [`AppServiceProvider`](app/Providers/AppServiceProvider.php) |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for the site in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
npm install
npm test
```

`php artisan test` runs the tests of the routes with a made-up secret and the cache in memory: the tutor's passcode and cookie, only the lesson's tutor on its page, the student link and its cookie, a wrong link, one lesson's cookie refused for another, the tokens' rooms, identities, metadata and grants, the same identity on a reconnect, names, expiry after three hours, and the request limits. `npm test` runs the tests of the board (strokes added once, clearing, pages, cutting long strokes, packing under the size limit, rejecting malformed messages, pointer positions) with Node.js 22 or later. No request goes to purpleUMe.

More: [documentation](https://purpleume.com/docs/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
