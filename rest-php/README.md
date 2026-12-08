# Rooms and participants from PHP (operator console)

A small operator console in plain PHP, built on the [PHP server SDK](https://github.com/purple-computer/purpleume-php-sdk). It lists the rooms that are open now, shows who is in one and what they publish, and lets an operator remove or ban a participant, mute a microphone, send an announcement, close a room, and mint a token to look into a room. The pages are rendered on the server behind a passcode sign-in; the API key secret never leaves the server.

| File | What it does |
| --- | --- |
| [`src/Console.php`](src/Console.php) | One PHP SDK call per action: list, get, close, remove, mute, announce, mint |
| [`src/App.php`](src/App.php) | The pages: sign-in, session and CSRF checks, the forms, the audit log |
| [`src/Lockout.php`](src/Lockout.php) | Blocks an address for a minute after 10 wrong passcodes |
| [`public/index.php`](public/index.php) | The front controller: settings, the session cookie, the response |
| [`templates/`](templates/) | The HTML of each page, every value escaped |
| [`tests/AppTest.php`](tests/AppTest.php) | Every page against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | FrankenPHP, and the settings for Render and Railway |

## Run it

You need PHP 8.3 or later with the curl and sodium extensions, [Composer](https://getcomposer.org/), and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Create your `.env` file. Put the secret in it as `PURPLEUME_API_SECRET`, and choose a passcode of at least 12 characters as `ADMIN_PASSCODE`:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/rest-php
   composer install
   cp .env.example .env
   php -S localhost:8080 -t public public/index.php
   ```

3. Open http://localhost:8080 and sign in with the passcode. To have a room to look at, join one, for example with the [quickstart](../quickstart/) in two browser windows, then reload the page.

## How it works

1. **The actions.** Each button posts a form to the server, which makes one SDK call and goes back to the page with a message:

   | Page or form | SDK call |
   | --- | --- |
   | `GET /` | `$client->rooms->listAll()` |
   | `GET /room?name=...` | `$client->rooms->get()` and `$client->participants->listAll()` |
   | `POST /room/close` | `$client->rooms->close()`: disconnects everyone |
   | `POST /participant/remove` | `$client->participants->remove()`, with `ban: true` for Remove and ban |
   | `POST /participant/mute` | `$client->participants->mute()` on the microphone |
   | `POST /room/message` | `$client->rooms->sendMessage()` on the topic `announcements` |
   | `POST /token` | `AccessToken->mint()`, locally, without a network call |

2. **Rooms are not created here.** A room exists while someone is in it: it starts when the first participant joins with a token for its name, and ends when the last one leaves or it is closed. A room that is not open answers `not_found`, which the console shows as a 404 page.
3. **Sign-in.** The passcode is compared in constant time. After 10 wrong tries an address is blocked for a minute. A correct passcode starts a new session id, so an id planted before cannot be used. The session cookie is `HttpOnly`, `SameSite=Strict`, and `Secure` behind HTTPS.
4. **CSRF.** Every form carries a random token from the session, and every POST without it is refused with 403, so another site cannot press the buttons.
5. **Remove and ban.** Remove disconnects the participant, who could join again at once with a token they still hold. With `ban: true` the identity cannot join that room again until its current tokens expire. After that, only your application decides: stop minting tokens for that identity if they should stay out.
6. **Mute.** A mute from the server holds for that identity and source until the room closes, even if they publish again or rejoin. Only the server can lift it: Unmute sends `muted: false`.
7. **Announcements.** `sendMessage` reaches everyone in the room whose client connected with `messages: true`, without a sender. It is not stored: whoever joins later does not get it.
8. **Tokens.** The token form mints a 10-minute token for the room and identity given. By default it can only watch and listen; with Publish ticked it may also send camera and microphone, for testing a room. The token is shown once on the next page.
9. **Errors.** The SDK throws `ApiException` with a stable `errorCode`. The console shows it as it is (`not_found`, `rate_limited`, ...), and bad input (`ValidationException`) is refused before any call.

## Deploy it

The [`Dockerfile`](Dockerfile) installs the packages with Composer and runs [FrankenPHP](https://frankenphp.dev/) as a non-root user on `$PORT` (8080 by default). `GET /healthz` answers 200; without the two variables every other page says which one is missing.

- **Render.** New > Blueprint, pick your copy of this repository, and set the Blueprint path to `rest-php/render.yaml`. It asks for `PURPLEUME_API_SECRET` and `ADMIN_PASSCODE`.
- **Railway.** Create a service from this repository with the root directory `rest-php`; [`railway.json`](railway.json) builds the Dockerfile and checks `/healthz`. Set the two variables and give the service a public domain.

## Before you go live

- **Real sign-in.** One shared passcode is a placeholder. Put the console behind your company's sign-in, so each action is tied to a person.
- **The audit log.** Each action is written to the PHP error log with the room and the identity. Keep it in a database with who did it and why, so you can answer appeals.
- **Sessions and the lockout.** Both are kept in files in the container's temporary folder, so a restart signs everyone out. With several instances, keep them in Redis or your database.
- **Closing rooms.** A closed room starts again as soon as someone joins with a valid token. To keep people out, stop minting tokens for that room in your application, or ban the identities.
- **Tokens from the console.** Anyone with the passcode can mint tokens for any room. Remove the form if your operators do not need it.
- **HTTPS.** Render and Railway serve the console over HTTPS. Anywhere else, put it behind HTTPS, or the passcode and the session cookie cross the network in clear text.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE to at least 12 characters` | Put the values in `.env` or in the service's environment and restart |
| `Wrong passcode.` | Sign in again with `ADMIN_PASSCODE` |
| `Too many wrong passcodes. Wait a minute.` | Wait a minute; the lockout counts per address |
| `The form expired.` | The session ended (a restart, or signing out in another tab). Reload and try again |
| `unauthorized` | The API key secret is incomplete or the key was revoked |
| `the room is not open` | Nobody is in the room any more; go back to the rooms |
| No room in the list | Rooms appear only while someone is in them. Join one first |
| `rate_limited` | Too many calls in a short time for this API key; wait and try again |
| The announcement does not appear in your app | The client must connect with `messages: true` and listen for `message` events |

## Test

```sh
composer install
composer test
```

runs every page against a stand-in for the REST API: sign-in with the passcode and the lockout, the CSRF token on every form, nothing reachable without signing in, the room list and the room page with the API key as Bearer token, escaping of names chosen by participants, `not_found` as a 404 page, close, remove, remove with `ban=true`, mute, unmute and announce with the exact REST calls, watch-only tokens by default, and `/healthz` without settings. They need no purpleUMe account.

More: [REST API](https://purpleume.com/docs/api/), [server SDKs](https://purpleume.com/docs/server-sdks/), [messages](https://purpleume.com/docs/messages/), [concepts](https://purpleume.com/docs/concepts/).
