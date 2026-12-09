# Remove a participant, from PHP

A host page that removes someone from a call, from a PHP server without a framework. `remove()` in [`src/App.php`](src/App.php) calls `$client->participants->remove($room, $identity)` of the [PHP server SDK](https://purpleume.com/docs/server-sdks/) (`purpleume/purpleume`), and writes a removal row so that the token route refuses that person a new token for the room for as long as the host chose. The people still in the call see who was removed from the `participantLeft` event. A join page is there so you can try it.

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

**On the Pro plan, the free allowance and the beta credit cover about 690 hours of two-person calls a month during the beta** (720p, video not moderated), and the free allowance alone about 345 hours after it. Removing someone costs nothing. If your project moderates video by default, moderation is billed on top. See [pricing](https://purpleume.com/pricing/).

[`render.yaml`](render.yaml) deploys it to Render as a Docker web service (New > Blueprint, Blueprint path `recipe-kick-participant-php/render.yaml`); [`railway.json`](railway.json) to Railway. Both build the [`Dockerfile`](Dockerfile): [FrankenPHP](https://frankenphp.dev/) 1.14 with PHP 8.3, one process that serves the pages and `public/index.php`, run as a user other than root.

| File | What it does |
| --- | --- |
| [`src/App.php`](src/App.php) | The routes: `remove()` (the recipe), the participants for the host page, `POST /api/token` that refuses someone removed a short while ago, `GET /healthz` |
| [`src/Removals.php`](src/Removals.php) | The removal rows: room, identity and until when, in one locked JSON file |
| [`public/index.php`](public/index.php) | The front controller: reads the settings and the request, calls `App::handle()` |
| [`public/host.html`](public/host.html), [`public/host.js`](public/host.js) | The host page: who is in the room, how long to keep them out, **Remove** |
| [`public/index.html`](public/index.html), [`public/app.js`](public/app.js) | The join page: a call with `@purpleume/rtc`, a line for each person who leaves, and the refusal while you are kept out |
| [`tests/AppTest.php`](tests/AppTest.php) | Tests of the passcodes, the removal, the refused token and the bad input, against a stand-in for the REST API |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The image and the settings for Render and Railway |

## Run it

You need PHP 8.3 or later with the `curl` and `sodium` extensions, [Composer](https://getcomposer.org/) and a purpleUMe account.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/recipe-kick-participant-php
   composer install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET`, and choose a `HOST_PASSCODE` and a `ROOM_PASSCODE` of at least 12 characters each. Start PHP's built-in web server:

   ```sh
   composer start
   ```

4. Open http://localhost:3000 in two windows and join the room `demo` in both, with different names and the room passcode. Use headphones or mute the speakers, or the two windows will feed back.
5. Open http://localhost:3000/host.html, type the host passcode and click **Show who is in the room**. Leave **keep them out for** at 10 minutes and click **Remove** next to one of them: that window says the host removed it, and the other one says who was removed. Click **Join** again in the removed window: the page says when you can join again.

### On Render

New > Blueprint in the Render dashboard, pick your copy of this repository, and set the Blueprint path to `recipe-kick-participant-php/render.yaml`. It asks for `PURPLEUME_API_SECRET`, `HOST_PASSCODE` and `ROOM_PASSCODE`, and checks `GET /healthz`.

### On Railway

Create a service from your copy of this repository and set its root directory to `recipe-kick-participant-php`. [`railway.json`](railway.json) builds the [`Dockerfile`](Dockerfile) and checks `GET /healthz`. Set the three variables in the service's variables, and give it a public domain.

## How it works

1. **One function removes people.** `remove()` checks the room and the identity, writes a removal row with an end time (unless the host chose 0 minutes), then calls `$client->participants->remove($room, $identity)`, which is `DELETE /v1/rooms/{room}/participants/{identity}` with the API key secret as Bearer token. It writes one JSON line with the room, the identity and the minutes to the log.
2. **Who may remove.** The host page keeps the passcode in the tab and sends it as `Authorization: Bearer ...`. `checkHost()` compares it with `HOST_PASSCODE` in constant time before any REST call; the API key secret never leaves the server.
3. **Keeping them out.** Tokens come only from `POST /api/token`, and it looks up the removal row for the room and the identity before it calls `mint()`. While the row is live it answers 403 `removed` with the end time, and the join page says when they can come back. Rows that have ended are dropped whenever the file is read.
4. **Someone who already left.** If the person left before the host clicked, the API answers `not_found`. `remove()` deletes the row it had just written and answers 404 "Not in the room any more".
5. **What the others see.** In the removed window, `disconnected` fires with the reason `kicked` and the SDK does not reconnect. Everyone else gets `participantLeft` with the reason `kicked`, and the page writes "Bob was removed by the host."
6. **The join page.** `POST /api/token` checks `ROOM_PASSCODE` and mints a 10-minute token for the room typed on the page. The identity is made from the name, so the same name comes back as the same identity and the removal row applies. In your application the identity is your user id.
7. **Testable without a server.** `App::handle()` takes the method, path, `Authorization` header and body as plain values and returns the status, headers and body; `public/index.php` does the I/O. The tests give the SDK client a stand-in transport instead of curl.

## Before you go live

- **Your sign-in.** The two passcodes stand in for your accounts. In `checkHost()`, load the signed-in user and check that they host this room, or have a staff role, and take identities from your user ids in `token()`.
- **A token they already hold.** A plain remove ends the session, but a token the person still holds works until it expires (10 minutes here), for someone who calls the SDK with it directly. If that matters, remove with `ban: true`: purpleUMe then refuses the identity in that room until its tokens expire.
- **The removal rows.** The JSON file is for one server. With several instances, or on a host whose disk is wiped on deploy, keep the rows in your database with who removed whom and why.
- **Reports from users.** purpleUMe moderates video only. Reports about chat, audio or behaviour come from your users: receive them in your application and act on them with this same function.
- **Many removals at once.** PHP keeps a worker busy for the length of the REST call. A host clicking **Remove** is fine; for staff removing many people, push the calls onto a queue.
- **HTTPS.** Render and Railway serve the pages over HTTPS. Anywhere else, put the server behind HTTPS: browsers allow the camera only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set HOST_PASSCODE to 12 or more characters` | Add the value to `.env` or to the service's environment variables, and restart |
| `Wrong passcode` | Type the host passcode on the host page and the room passcode on the join page |
| `Nobody is in demo right now.` while people are in a call | They joined another room name, or with a token of another project |
| `Not in the room any more` | The participant left before you clicked |
| `The host removed you. You can join again at ...` | That is the removal row working. Wait, or choose 0 minutes next time |
| `purpleUMe could not be reached.` | Check the server's network. On Windows, PHP's curl needs a CA bundle: set `curl.cainfo` in `php.ini` |
| `unauthorized` | Check that the secret is complete and that the key has not been revoked |
| `connection_failed` or a long wait on the join page | Run the [network test](https://purpleume.com/network-test/) |

## Test

```sh
composer test
```

runs the tests with a stand-in for the REST API and a made-up secret: `/healthz` answers without settings, the host routes refuse a missing or wrong passcode before any REST call, the participants are listed, a removal sends `DELETE /v1/rooms/demo/participants/ann` and refuses the next token in that room only, 0 minutes lets them back at once, someone who left answers 404 and is not kept out, bad input is refused before any call, the token names the room and the identity from the name, and ended rows drop out. No request goes to purpleUMe.

More: [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/), [browser SDK](https://purpleume.com/docs/web-sdk/), [reconnection and disconnect reasons](https://purpleume.com/docs/reconnection/).
