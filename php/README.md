# PHP: a video call between two tabs

The [quickstart](../quickstart/) with its server in plain PHP, without a framework: one router script for PHP's built-in web server that serves the page, signs connection tokens and receives webhooks. The page is the same.

| File | What it does |
| --- | --- |
| [`router.php`](router.php) | Serves the page, signs connection tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) and verifies webhooks |
| [`public/app.js`](public/app.js) | Joins the room, publishes the camera and microphone, and shows everyone else with `@purpleume/rtc` |

## Run it

You need PHP 8.3 or later with the `sodium`, `curl` and `json` extensions, [Composer](https://getcomposer.org/), and a purpleUMe account. Most PHP builds include the three extensions. On RHEL, AlmaLinux, Rocky Linux and other distributions of that family, the `sodium` extension is not in the base repositories: install `php-sodium` from [EPEL](https://docs.fedoraproject.org/en-US/epel/). Check with `php -m`.

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Install the package and create your `.env` file:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/php
   composer install
   cp .env.example .env
   ```

3. Put the secret in `.env` as `PURPLEUME_API_SECRET`, then start the server:

   ```sh
   php -S 127.0.0.1:3000 router.php
   ```

4. Open http://localhost:3000 in two tabs and click **Join** in both. Use headphones or mute the speakers, or the two tabs will feed back.

## How it works

1. The page asks your server for a token. `AccessToken::mint` signs it with the API key secret, which never leaves the server.
2. `Room.connect(token)` joins the room named in the token. The room starts when the first person joins and ends when the last one leaves.
3. Each tab publishes its camera and microphone. The other tab receives a `trackSubscribed` event and adds the track to the page.
4. The page loads `@purpleume/rtc` from the jsDelivr CDN. An import map in `index.html` pins the exact version and its integrity hash, so no Node.js tooling is needed.

## Webhooks (optional)

purpleUMe can tell your server when people join and leave, when moderation flags a video, and when the account's moderation is paused or resumes.

1. Open a tunnel to port 3000 that forwards only the path `/webhooks/purpleume`. The address must be public and start with `https://`. `/token` refuses requests that come through the tunnel.
2. In the dashboard, add a webhook endpoint with the address `https://<your host>/webhooks/purpleume`.
3. Put its signing secret (`whsec_...`) in `.env` as `PURPLEUME_WEBHOOK_SECRET` and restart. The events appear in the server's log.

`Webhook::verify` checks the signature over the raw body from `php://input`, so the receiver never decodes the JSON before verifying it. A delivery can arrive more than once, so the receiver skips event ids it has already seen, and it accepts event types it does not know.

## Before you use it in your application

- `/token` gives a token to anyone who asks, so this server listens on your computer only, and `/token` also refuses requests that came through a tunnel or a proxy. Do not publish this server: anyone who could reach `/token` could join your room under any name, on your bill. In your application, check who is signed in and decide the room and the identity on the server.
- PHP's built-in web server is for development. Run your application behind PHP-FPM or another production server, and set the secrets in its environment.
- Store the webhook event ids you have handled in your database. This example keeps them in a file in the system's temporary directory.
- Serve `@purpleume/rtc` from your own server or bundle it with your page instead of loading it from a CDN.
- Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| `Failed opening required '.../vendor/autoload.php'` | Run `composer install` in this folder |
| `the server has no API key` | Create `.env` from `.env.example`, put the secret in it and reload the page |
| `apiSecret: is not an API key secret` | Check that `.env` has the complete secret, starting with `pum_sk_` |
| `unauthorized` | Check that the key has not been revoked |
| Composer reports `ext-sodium` missing | Install the sodium extension (from EPEL on RHEL and AlmaLinux) |
| `device_permission_denied` | Allow the camera and microphone for `localhost` in the browser |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Webhooks answer 400 | Check that `PURPLEUME_WEBHOOK_SECRET` is the signing secret of that endpoint |

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [webhooks](https://purpleume.com/docs/webhooks/).
