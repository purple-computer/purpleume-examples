# Online class in Laravel

The [online-class](../online-class/) example written as a Laravel application. A teacher starts a class and gives the students a code. Students join with their name and watch and hear the teacher, who can share their screen. Students raise a hand; the teacher lets one of them speak, and everyone sees and hears that student until the teacher stops them. There is a text chat, and purpleUMe checks every video and blurs or hides what it flags. A controller mints tokens and calls the REST API with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk); the page joins with [`@purpleume/rtc`](https://www.npmjs.com/package/@purpleume/rtc), bundled by Vite.

**On the Pro plan, the free allowance and the beta credit cover about 52 hours of class a month during the beta** (a teacher and nine students, with the teacher's camera and screen moderated the whole time), and the free allowance alone about 26 hours after it. Every student on camera adds to the cost while they speak. On the Free plan, moderation is limited to [1 hour a month](https://purpleume.com/docs/moderation/#free-plan-limit) once you confirm your email, or 10 hours once you add a card, counted for each moderated video: about 30 minutes or 5 hours of class with the teacher's camera and screen. After that, moderation pauses until the next month, and your project's [fail mode](https://purpleume.com/docs/moderation/#fail-modes) decides whether video keeps flowing. See [pricing](https://purpleume.com/pricing/).

| File | What it does |
| --- | --- |
| [`routes/api.php`](routes/api.php) | The endpoints the page calls, with their middleware: the settings check and the rate limits |
| [`app/Http/Controllers/ClassController.php`](app/Http/Controllers/ClassController.php) | `POST /api/teacher`, `/api/join`, `/api/token`, `/api/speak`, `/api/end`, `/api/leave` and `GET /api/me` |
| [`app/Services/Classes.php`](app/Services/Classes.php) | Classes, sessions and who may speak, in Laravel's cache (Redis) |
| [`app/Providers/AppServiceProvider.php`](app/Providers/AppServiceProvider.php) | The SDK's `AccessToken` and `PurpleumeClient` from the API key secret, and the named rate limiters |
| [`resources/views/class.blade.php`](resources/views/class.blade.php), [`resources/js/app.js`](resources/js/app.js) | The page for both sides: the teacher's camera, screen share, the students with Allow to speak, raising a hand, and the chat |
| [`tests/`](tests) | Tests of the routes and the class store, with a made-up secret and a stand-in for purpleUMe's REST API |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`compose.yaml`](compose.yaml), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | One container with [FrankenPHP](https://frankenphp.dev/), Redis next to it, and the settings for Render and Railway |

## Run it

You need a purpleUMe account, and either Docker, or PHP 8.3 or later with [Composer](https://getcomposer.org/), Node.js 20.19 or later and a Redis server.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/online-class-laravel
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, and choose a passcode of 8 or more characters for `TEACHER_PASSCODE`. Start the application and Redis with Docker:

   ```sh
   docker compose up --build
   ```

   Or without Docker, with Redis running on your computer (or `CACHE_STORE=file` in `.env` for one process):

   ```sh
   composer install
   npm install
   npm run build
   php artisan serve
   ```

4. Open http://localhost:8000, type the passcode under "Teach a class" and press **Start a class**. The page shows the class code and a link.
5. Open the link in a private window (or another browser), type a name and press **Join**. Press **Share screen** in the teacher's window, **Raise hand** in the student's window, and **Allow to speak** next to that student.

Use headphones or mute the speakers, or the windows will feed back. Two tabs of the same window share the cookie, so they are the same person.

The application needs no database and no `APP_KEY`: it has no Laravel sessions, and the classes live in Redis.

## How it works

1. **The teacher.** `POST /api/teacher` checks the passcode, which stands in for your sign-in, and starts a session: a random id in an HttpOnly, `SameSite=Lax` cookie, with the role and the class kept in the cache. The server makes a class code, such as `K7MQ2D`, and a room name (`class-<uuid>`) that nobody types. `Cache::add` writes the class only when its code is free, so two classes never share one.
2. **Students.** `POST /api/join` takes only the code and a name. The server looks up the room and makes a random identity for the student (`s-<uuid>`), which others in the class see; the cookie stays private. The browser never picks a room or an identity.
3. **The token.** `POST /api/token` reads the session and calls `$tokens->mint(room: ..., identity: ..., name: ..., metadata: ..., ttl: 600, grants: ..., moderation: true)`. The teacher's grants allow `camera`, `microphone` and `screen`; a student's have `publish: false` until the teacher allows them to speak, so purpleUMe refuses anything they try to publish. All tokens have `message: true` for the chat. The page passes the same route as `getToken`, so the SDK gets a new token when it reconnects.
4. **The page.** The Blade view loads its script with `@vite`; Vite bundles `@purpleume/rtc` into it. The script calls `Room.connect(token, { getToken, messages: true })`, publishes by role, and redraws the tiles after the room's events (`trackSubscribed`, `participantLeft` and others).
5. **Screen share.** `publishScreen()` publishes the screen as a second video track next to the camera. Students show it large, with the teacher's camera beside it. When the teacher stops sharing from the browser's own bar, the SDK unpublishes the track.
6. **Raising a hand.** The student's page sends a message with the topic `hand` to the teacher only (`room.sendMessage(payload, { topic: 'hand', to: 'teacher' })`).
7. **Allowing to speak.** A token's grants are fixed for the connection it opens. So `POST /api/speak` records the decision, lifts any server mute with `$client->participants->mute($room, $identity, ['muted' => false, 'sources' => [...]])`, and sends the student a message with the topic `speak` with `$client->rooms->sendMessage(...)`. The student's page leaves and joins again with a new token, which now allows the camera and the microphone, and publishes both. Messages from the server arrive without a sender, and the page acts only on those, so another student cannot fake one.
8. **Stopping.** Stop speaking records the decision, mutes the student's camera and microphone for the room (it takes effect at once, whatever the student's page does), and sends the same message, so the page joins again with a token that cannot publish. A mute set by the server can only be lifted by the server; until the page has rejoined, its Unmute button is disabled.
9. **Moderation.** Every token turns moderation on. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the page says that it was hidden by moderation. While your account's moderation is paused, the page says that video is not being checked.
10. **Ending.** End class removes the class first, so nobody gets a new token, then closes the room with `$client->rooms->close($room)`, which disconnects everyone.
11. **Limits.** Named rate limiters in [`AppServiceProvider`](app/Providers/AppServiceProvider.php) allow 120 requests a minute per IP address on `/api` (`throttle:api`), and 10 tries of the teacher's passcode per IP address in 10 minutes (`throttle:passcode`).

## Deploy it

The [`Dockerfile`](Dockerfile) builds the page's script with Node.js, installs the PHP packages without the development ones, and runs FrankenPHP as user `app` on `$PORT` (8080 by default). `GET /healthz` answers 200 while the application is up; it does not touch Redis.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `online-class-laravel/render.yaml`. It creates the web service and a Key Value (Redis) instance, sets `REDIS_URL` from it, and asks for `PURPLEUME_API_SECRET` and `TEACHER_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `online-class-laravel`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Add a Redis database to the project, and set `REDIS_URL` to `${{Redis.REDIS_URL}}`, `PURPLEUME_API_SECRET` and `TEACHER_PASSCODE` in the service's variables. Give it a public domain.

## Before you go live

This example shows the mechanics. Running classes is your responsibility:

- **Redis.** Keep `CACHE_STORE=redis`. The `file` store is not shared between servers, and the `array` store forgets everything after each request. Give Redis the `noeviction` policy (the Render Blueprint does), so that classes are not dropped to make room.
- **Sign-in.** Replace the shared passcode with your own accounts for teachers (one of Laravel's starter kits, for example), and, if your classes are not open to anyone with the code, for students too. Keep the rule that the server decides the room and the identity.
- **While moderation is paused.** On the Free plan, moderation pauses once the account reaches its [monthly limit](https://purpleume.com/docs/moderation/#free-plan-limit), until the next billing period, and while a new sign-up is being reviewed. No video is analysed then, so nothing is blurred or hidden for what it shows. With the [fail mode](https://purpleume.com/docs/moderation/#fail-modes) `open`, the teacher's and the students' video keeps flowing unchecked; with `closed`, the server holds it back until moderation resumes, and the class sees no video. Choose the fail mode before your first class, or move to a paid plan, which has no monthly limit.
- **Children.** If your students are children, follow the law where you operate on their data and their consent, and write terms of use.
- **Recordings.** purpleUMe does not record classes. If your school needs recordings, record them on your own server; [`go-recorder`](../go-recorder/) in this repository is a sample of a server-side recorder. Tell the class when you record.
- **Room size.** The Free plan allows 10 participants per room, Pro 25 and Business 100. See [pricing](https://purpleume.com/pricing/).
- **Spending limit.** Set a spending limit in the dashboard.
- **Proxies.** [`bootstrap/app.php`](bootstrap/app.php) trusts `X-Forwarded-For` and `X-Forwarded-Proto` from any address, because on Render and Railway the application is reachable only through their proxy; then the rate limits count real addresses and the cookie is marked `Secure`. Behind your own proxy, list its address in `trustProxies` instead.
- **HTTPS.** Browsers allow the camera and microphone only on `https://` pages and on `localhost`.
- **The secret.** It stays in the server's environment. Do not give it a name that starts with `VITE_`: Vite puts those values in the page's JavaScript.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET in .env` | Put the secret in `.env` and restart, or add it to the service's environment variables |
| `Set TEACHER_PASSCODE to at least 8 characters` | Set a passcode of 8 or more characters in the same place |
| `Connection refused [tcp://127.0.0.1:6379]` in the log | Redis is not running. Start it, use `docker compose up`, set `REDIS_URL`, or use `CACHE_STORE=file` on your computer |
| `Vite manifest not found` | Run `npm install` and `npm run build`, or `npm run dev` next to `php artisan serve` |
| `no class with this code` | Check the code, or the teacher ended the class |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone (and, for the teacher, screen sharing) for the site in the browser |
| `did not get the message` after Allow to speak | The student was reconnecting. Press the button again |
| `limit_exceeded` | The room is full for your plan. See Room size above |
| `Moderation is paused` | Your account reached the Free plan's monthly moderation limit, or its sign-up is being reviewed. See the dashboard, and "Before you go live" |
| `reached its monthly spending limit` | Raise the spending limit in the dashboard, or wait for the next billing period |
| `too many requests, slow down` | More than 120 requests a minute, or 10 passcode tries in 10 minutes, from one address. Wait a little |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer install
cp .env.example .env
php artisan test
```

runs the tests with a made-up secret: the passcode and its rate limit, the room, identity, metadata and grants in the teacher's and the students' tokens, Allow to speak and Stop speaking (the mute and the message from the server), who may do that, ending the class, leaving, the settings check, and the class store, with the cache in memory and a stand-in for purpleUMe's REST API. They need neither Redis nor a purpleUMe account.

More: [documentation](https://purpleume.com/docs/), [moderation](https://purpleume.com/docs/moderation/), [messages](https://purpleume.com/docs/messages/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/).
