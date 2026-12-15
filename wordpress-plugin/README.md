# WordPress plugin: video rooms on your pages

A WordPress plugin that puts a purpleUMe video room on any page, with a block or a shortcode. Logged-in users join; the roles you choose publish their camera and microphone, the others watch. Visitors who are not logged in see a link to log in. It signs tokens with the [PHP SDK](https://github.com/purple-computer/purpleume-php-sdk) and runs the call with [`@purpleume/rtc`](https://purpleume.com/docs/web-sdk/), both bundled in the plugin zip.

To use the plugin rather than build it, install **purpleUMe** from the WordPress.org plugin directory: [wordpress.org/plugins/purpleume](https://wordpress.org/plugins/purpleume/), or search for "purpleUMe" under **Plugins → Add New Plugin**. It is this example made ready for the directory, and its source is [purpleume-wordpress](https://github.com/purple-computer/purpleume-wordpress). This folder stays the example to read and change.

| File | What it does |
| --- | --- |
| [`purpleume-video-rooms/includes/class-room.php`](purpleume-video-rooms/includes/class-room.php) | The `[purpleume_room]` shortcode and the block's output: the call UI, or a message for people who cannot join |
| [`purpleume-video-rooms/includes/class-token-route.php`](purpleume-video-rooms/includes/class-token-route.php) | `POST /wp-json/purpleume/v1/token`: decides the room, the identity and the grants, and signs the token |
| [`purpleume-video-rooms/includes/class-webhook-route.php`](purpleume-video-rooms/includes/class-webhook-route.php) | `POST /wp-json/purpleume/v1/webhook`: verifies deliveries and fires WordPress actions |
| [`purpleume-video-rooms/includes/class-settings.php`](purpleume-video-rooms/includes/class-settings.php) | Settings → purpleUMe: API key, region, who may publish, moderation, webhook secret |
| [`purpleume-video-rooms/assets/room.js`](purpleume-video-rooms/assets/room.js) | Join, Leave, mute, camera off and the video tiles, with `@purpleume/rtc` |
| [`purpleume-video-rooms/block/`](purpleume-video-rooms/block/) | The block: `block.json`, the server-side `render.php` and a plain JavaScript editor script, with no build step |
| [`bin/build-zip.sh`](bin/build-zip.sh) | Builds the plugin zip with the PHP and JavaScript SDKs inside |

## Run it

You need a WordPress site (6.7 or later) on PHP 8.3 or later with the `sodium`, `curl` and `json` extensions, and a purpleUMe account. To build the zip you also need PHP 8.3 with the `zip` extension, [Composer](https://getcomposer.org/) and Node.js 20 or later on your computer. On RHEL, AlmaLinux, Rocky Linux and other distributions of that family, install `php-sodium` from [EPEL](https://docs.fedoraproject.org/en-US/epel/).

1. In the [dashboard](https://dashboard.purpleume.com/), create a project and an API key in it. Copy the key's secret (`pum_sk_...`); it is shown only once.
2. Build the plugin zip:

   ```sh
   git clone https://github.com/purple-computer/purpleume-examples.git
   cd purpleume-examples/wordpress-plugin
   bin/build-zip.sh
   ```

   It writes `build/purpleume-video-rooms.zip`, and the same files unpacked in `build/purpleume-video-rooms/`. If `php` or `composer` is not on your `PATH`, set `PHP=/path/to/php` and `COMPOSER_CMD="php /path/to/composer.phar"`.

3. In WordPress, go to **Plugins → Add New Plugin → Upload Plugin**, choose the zip, click **Install Now** and then **Activate**. (Or copy `build/purpleume-video-rooms/` into `wp-content/plugins/` and activate it on the Plugins screen.)
4. Go to **Settings → purpleUMe**, paste the secret and click **Save Changes**. The other settings can stay as they are: administrators, editors and authors publish their camera and microphone, contributors and subscribers watch, moderation is on.
5. Create a page, add the **purpleUMe Video Room** block (or the shortcode `[purpleume_room room="lobby"]`) and publish it.
6. Open the page in a normal window and in a private window, logged in as two different users, and click **Join** in both. Use headphones or mute the speakers, or the two windows will feed back.

## How it works

1. **The page.** The shortcode and the block render on the server. A visitor who is not logged in gets a link to the login page and nothing else. For a logged-in user the plugin prints the buttons, the room name and a signature of the room name, and enqueues the call script, so pages without a room never load the SDK.
2. **Which room.** The token route mints tokens only for room names that come with a valid signature: an HMAC of the name with the site's `AUTH_SALT`. Only the site can make one, and it does so only when it renders a room, so a user cannot ask for a token for any other room. The signature is the same for every user, so pages with a room can still be cached.
3. **The token.** The page posts the room name and the signature to `/wp-json/purpleume/v1/token` with the `wp_rest` nonce, which is what lets the REST API use the login cookie. The server takes everything else from the logged-in user: the identity `wp-<user id>`, the display name, and grants written out from the role settings. Tokens last 600 seconds; people already in the call stay connected. Each user can get 10 tokens a minute.
4. **Watch only.** A user whose roles only watch gets a token with `publish: false` and no sources, so they could not publish even with their own code. The page shows them everyone who publishes, and no camera of their own.
5. **Moderation.** With moderation on, the token turns it on for each participant's video. When purpleUMe flags a video, the SDK blurs it or replaces it with black for everyone watching, and the tile says that it was hidden by moderation. While the account's moderation is paused, the tile says that the video is not checked by moderation.
6. **Mute and camera off.** Both use `setMuted`: the track stays published and sends nothing, and the others see "muted" or "camera off" under the tile. The browser's camera indicator stays on. When the server mutes someone (your code calling the REST API, for example), their button is disabled and says so: only the server can lift that mute.
7. **The SDK.** `@purpleume/rtc` is bundled in the plugin (`assets/vendor/purpleume-rtc/`, with its licence), registered as a script module, and WordPress's import map points `@purpleume/rtc` at it. No CDN.

## Webhooks (optional)

purpleUMe can tell your site when people join and leave, when moderation flags a video, and when the account's moderation is paused or resumes.

1. In the dashboard, add a webhook endpoint with the address shown under **Webhook signing secret** in Settings → purpleUMe: `https://<your site>/wp-json/purpleume/v1/webhook` (or `https://<your site>/?rest_route=/purpleume/v1/webhook` without pretty permalinks).
2. Paste the endpoint's signing secret (`whsec_...`) into the settings and save.

The route verifies the signature over the raw request body, skips event ids it has already handled (for a day), and accepts event types it does not know. Every event fires `purpleume_webhook_event`. `moderation.paused` and `moderation.resumed` write a line to the PHP error log. A `moderation.flagged` event also writes a line to the PHP error log and fires `purpleume_moderation_flagged`:

```php
// In your theme's functions.php or your own plugin.
add_action( 'purpleume_moderation_flagged', function ( array $data, int $user_id, Purpleume\WebhookEvent $event ) {
	// $data: incidentId, room, participant, track, category, score, action, processedIn.
	// $user_id: the WordPress user whose video was flagged, or 0.
	if ( $user_id ) {
		update_user_meta( $user_id, 'purpleume_last_flagged', time() );
	}
}, 10, 3 );
```

To also remove the person from the room, call the REST API from that action: `( new Purpleume\PurpleumeClient( PurpleumeVideoRooms\Settings::api_secret() ) )->participants->remove( $data['room']['name'], $data['participant']['identity'], region: $event->region, ban: true )`. Answer within 10 seconds: hand slow work to WP-Cron or a queue.

## Before you use it in your application

- **The secret.** The settings keep the API key secret in the `wp_options` table, so it is also in your database backups. To keep it out of the database, define it in `wp-config.php` instead; the constant wins over the setting:

  ```php
  define( 'PURPLEUME_API_SECRET', 'pum_sk_...' );
  define( 'PURPLEUME_WEBHOOK_SECRET', 'whsec_...' ); // optional
  ```

- **Who can open a room.** Anyone who can edit posts can put a room name on a page, and a preview is enough for the site to sign it. If contributors must not open rooms, check the room name against a list in `Token_Route::handle`.
- **Room names are per project.** Two sites that use the same project and the same room name share the room. Give each site its own project, or room names of its own.
- **Signatures and salts.** Changing `AUTH_SALT` changes every signature: pages cached before the change get `room_not_allowed` until the cache is cleared.
- **Caching.** The page carries a REST nonce that lasts up to a day. Do not serve cached pages with a room to logged-in users (most caching plugins already skip them). Someone who keeps a page open for more than a day and loses the connection has to reload it.
- **De-duplication and limits.** Webhook event ids and the token limit are kept in transients. Two copies of a delivery that arrive at the same instant can both be handled; if that matters, store the ids in a table with a unique index.
- **Paused moderation.** On the Free plan, moderation pauses when the account uses up its monthly moderation minutes or free allowance ([Free plan limit](https://purpleume.com/docs/moderation/#free-plan-limit)), and it can pause while a sign-up is under review. Nothing is analysed meanwhile: with fail mode `open` video keeps flowing unchecked, with `closed` the server holds moderated video back ([fail modes](https://purpleume.com/docs/moderation/#fail-modes)). The tiles say so; choose the fail mode that suits a public site.
- **Moderation off.** Turning moderation off in the settings takes effect only if your project allows tokens to override moderation.
- **Libraries are not prefixed.** The zip ships the PHP SDK in `vendor/` under its own namespace, `Purpleume\`. If another plugin on the same site bundles a different version of the SDK, whichever plugin loads first provides the classes for both. A tool such as [Strauss](https://github.com/BrianHenryIE/strauss) or [PHP-Scoper](https://github.com/humbug/php-scoper) can move the SDK into a namespace of your own if you distribute your plugin widely.
- **Licence.** The plugin is under the Apache License 2.0, which the Free Software Foundation considers compatible with version 3 of the GPL, so it can be combined with WordPress (GPLv2 or later) under GPLv3. The zip includes `LICENSE` and `NOTICE`, and the bundled SDKs keep their own.
- Browsers allow the camera and microphone only on `https://` pages and on `localhost`.

## If it does not work

| What you see | What to do |
| --- | --- |
| The plugin will not activate, or says it needs a newer PHP | Use PHP 8.3 or later with the `sodium` extension (from EPEL on RHEL and AlmaLinux) |
| `purpleUMe Video Rooms is missing its libraries` | You installed the folder from the repository. Install the zip that `bin/build-zip.sh` makes |
| `Add your API key in Settings → purpleUMe` | Paste the key's secret in the settings and save |
| `That is not an API key secret` | Paste the complete secret, starting with `pum_sk_` |
| `Log in to join the video room` after clicking Join, while logged in | The page came from a cache with an old nonce. Reload it, and keep logged-in users out of the page cache |
| `This room is not on this site` | The page was cached before the site's salts changed. Clear the cache |
| `Too many requests` | Wait a minute |
| `unauthorized` | Check that the key has not been revoked |
| `device_permission_denied` | Allow the camera and microphone for your site in the browser, and use `https://` |
| `connection_failed` or a long wait | Run the [network test](https://purpleume.com/network-test/) |
| Webhooks answer 400 | Check that the webhook secret in the settings is the signing secret of that endpoint |
| Webhooks answer 500 | Add the webhook signing secret in the settings |

More: [documentation](https://purpleume.com/docs/), [browser SDK](https://purpleume.com/docs/web-sdk/), [server SDKs](https://purpleume.com/docs/server-sdks/), [moderation](https://purpleume.com/docs/moderation/), [webhooks](https://purpleume.com/docs/webhooks/).
