# Moderation API, in PHP

A small PHP server, without a framework, that your staff's tools call to look after moderation: it reads and changes the project's moderation settings, lists the moderation incidents, and removes or bans a participant. The tools send a passcode; the server holds the API key secret and calls the REST API with the [PHP server SDK](https://purpleume.com/docs/server-sdks/) (`purpleume/purpleume`). The same server exists in [Node.js](../moderation-api-node/), [Python](../moderation-api-python/) and [Go](../moderation-api-go/), with the same routes. For a console with pages, see [moderation-admin](../moderation-admin/).

**Status:** This example has not yet been tested on Render or Railway. It runs locally as described below. If you hit a problem, please open an issue.

<details>
<summary>日本語</summary>

**動作確認の状況:** このサンプルは、Render・Railway での動作をまだ確かめていません。下の手順でローカルでは動きます。問題があれば Issue でお知らせください。

</details>

These calls are not metered: purpleUMe counts minutes while people are in rooms, and moderation minutes for the video it checks. See [pricing](https://purpleume.com/pricing/).

[`render.yaml`](render.yaml) deploys it to Render as a Docker web service (New > Blueprint, Blueprint path `moderation-api-php/render.yaml`); [`railway.json`](railway.json) to Railway. Both build the [`Dockerfile`](Dockerfile): [FrankenPHP](https://frankenphp.dev/) 1.14 with PHP 8.3, one process that serves `public/index.php`, run as a user other than root.

| File | What it does |
| --- | --- |
| [`public/index.php`](public/index.php) | The front controller: reads the environment and the request, makes the REST client, sends the answer |
| [`src/App.php`](src/App.php) | The routes, the passcode check and the answers to purpleUMe's errors, as a method that takes plain values |
| [`src/Rules.php`](src/Rules.php) | The checks of what a caller sends: the passcode, the incident filters, the settings |
| [`tests/`](tests/) | PHPUnit tests of the routes with a fake `Transport` in place of the network, and of the checks |
| [`Dockerfile`](Dockerfile), [`Caddyfile`](Caddyfile), [`render.yaml`](render.yaml), [`railway.json`](railway.json) | The image and the settings for Render and Railway |

## Run it

You need PHP 8.3 or later with the `curl` and `sodium` extensions, [Composer](https://getcomposer.org/), a purpleUMe account, and a project with rooms to look at. Any of the other examples, for example [quickstart](../quickstart/), can make some.

1. In the [dashboard](https://dashboard.purpleume.com/), create an API key in the project you want to moderate. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the packages and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/moderation-api-php
   composer install
   cp .env.example .env
   ```

3. In `.env`, set `PURPLEUME_API_SECRET` and a passcode of 12 or more characters as `ADMIN_PASSCODE`, then start PHP's built-in web server:

   ```sh
   composer start
   ```

4. Call it from another terminal (put your passcode in `P`):

   ```sh
   P='your passcode'
   curl -H "Authorization: Bearer $P" http://localhost:3000/moderation/settings
   curl -H "Authorization: Bearer $P" 'http://localhost:3000/moderation/incidents?limit=10'
   curl -X PATCH -H "Authorization: Bearer $P" -H 'content-type: application/json' \
     -d '{"actions":{"sexual":"block"}}' http://localhost:3000/moderation/settings
   ```

5. Start a call in another example of the same project, then take someone out of it with their room and identity:

   ```sh
   curl -X DELETE -H "Authorization: Bearer $P" http://localhost:3000/rooms/quickstart/participants/alice
   curl -X DELETE -H "Authorization: Bearer $P" 'http://localhost:3000/rooms/quickstart/participants/alice?ban=true'
   ```

## How it works

| Route | REST API | SDK |
| --- | --- | --- |
| `GET /healthz` | none | none |
| `GET /moderation/settings` | `GET /v1/moderation/settings` | `$client->moderation->getSettings()` |
| `PATCH /moderation/settings` | `PATCH /v1/moderation/settings` | `$client->moderation->updateSettings($patch)` |
| `GET /moderation/incidents?room=&since=&limit=&cursor=&region=` | `GET /v1/moderation/incidents` | `$client->moderation->listIncidents(...$query)` |
| `DELETE /rooms/{room}/participants/{identity}?ban=true&region=` | `DELETE /v1/rooms/{room}/participants/{identity}` | `$client->participants->remove($room, $identity, region: ..., ban: ...)` |

1. **The passcode.** Every route but `/healthz` wants `Authorization: Bearer <ADMIN_PASSCODE>`. `hash_equals` on SHA-256 digests takes the same time whatever is sent. Without the right passcode the answer is `401` and purpleUMe is not called.
2. **Settings.** `GET` answers with the settings as the REST API returns them. The SDK returns them as an array, where JSON's `{}` becomes `[]`; `App::settingsOut` turns `actions` and `thresholds` back into objects before they are sent on. `PATCH` takes the same JSON as `PATCH /v1/moderation/settings`: `enabled`, `mode` (`auto`, or `fixed` on a paid plan), `failMode`, `actions` and `thresholds` per category (`sexual`, `violence`, `dangerous`), `sources`, `allowTokenOverride`, `allowRemoteProcessing` and `allowExternalProcessing`. `Rules::settingsPatch` checks every field first; anything it does not know is refused with `400` before a request is made. Only the fields you send change, and in `actions` and `thresholds` only the categories you send. Changes apply to rooms in progress within seconds; `mode` to rooms opened afterwards.
3. **Incidents.** One page, newest first, as `{"data": [...], "nextCursor": ...}`. Pass `nextCursor` back as `cursor` for the next page; it is `null` on the last one. `Rules::incidentQuery` builds the named arguments of `listIncidents`; the REST API filters by room, time (`since`, RFC 3339) and region. An incident has the time, the category and score, the action applied, the room, the participant's identity and the track's source. purpleUMe stores no frames.
4. **Remove and ban.** Without `ban` the participant is disconnected and can join again at once with a token they still hold. With `?ban=true` the identity also cannot join this room again until the tokens it holds expire. Both answer `204`.
5. **Errors.** An `ApiException` keeps its status and `errorCode` (`404 not_found` when nobody with that identity is in the room, `403 payment_method_required` for `fixed` on the Free plan), with the `requestId` to quote to support; a `5xx` becomes `502`, and so does a `ConnectionException`. A missing `PURPLEUME_API_SECRET` or `ADMIN_PASSCODE` is a `500` that says which.
6. **Audit log.** Every change of settings, remove and ban is written to standard error as one JSON line.

## Before you go live

- **Who may call it.** One passcode is shared by everyone who has it. Put the server behind your company's sign-in (an identity-aware proxy, or your own accounts with a moderator role), and add a limit on failed attempts per address. Rotate the passcode when someone leaves.
- **A record of decisions.** Keep who removed or banned whom, when and why, in your database, so that you can answer appeals. Here, decisions go to the log only.
- **Banning from your service.** A ban keeps an identity out of one room until its tokens expire. To keep a person out of everything, put them on your own blocklist and have your token server refuse them. Keep token lifetimes short, so that a ban takes hold soon.
- **Reports from users.** purpleUMe moderates video. Reports about chat, audio or behaviour come from your users: receive them in your application and act on them with this remove and ban.
- **What moderation does not do.** It does not detect child sexual abuse material or estimate age, and its models make mistakes in both directions. A flag is a score above a threshold. Read [moderation](https://purpleume.com/docs/moderation/) before you choose actions and thresholds.
- **Personal data.** Identities and incident times are personal data in many places. Decide who may read them and how long your logs keep them.
- **PHP's built-in server.** `composer start` is for your computer. On a server, use the Docker image (FrankenPHP) or your own PHP-FPM behind a web server, with `public/` as the document root.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Set PURPLEUME_API_SECRET` or `Set ADMIN_PASSCODE` | Add it to `.env` and restart, or to the environment of the service |
| `502` with `purpleUMe could not be reached.` on your computer | PHP's curl has no CA certificates: set `curl.cainfo` in `php.ini` to a CA bundle (common with PHP on Windows) |
| `401 unauthorized` from this server | Send `Authorization: Bearer <passcode>` with the value of `ADMIN_PASSCODE` |
| `401` with `"error":"unauthorized"` and a `requestId` | purpleUMe refused the secret: check that it is complete and that the key has not been revoked |
| `404 not_found` on DELETE | Nobody with that identity is in that room now, or the room is in another region: add `?region=` |
| `403 payment_method_required` when saving `mode` `fixed` | Fixed mode needs a paid plan (Pro or above) |
| No incidents | Nothing was flagged in this project in the last 90 days, or moderation is off: see `enabled` in the settings |

## Test

```sh
composer test
```

runs the PHPUnit tests of the routes with a fake `Purpleume\Http\Transport`, which checks the requests the SDK would send (the passcode, the settings, the filters, remove and ban with `ban=true`, purpleUMe's errors), and of the checks in `src/Rules.php`.

More: [moderation](https://purpleume.com/docs/moderation/), [server SDKs](https://purpleume.com/docs/server-sdks/), [REST API](https://purpleume.com/docs/api/).
