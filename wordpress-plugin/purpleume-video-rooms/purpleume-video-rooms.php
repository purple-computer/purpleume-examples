<?php
/**
 * Plugin Name:       purpleUMe Video Rooms (example)
 * Plugin URI:        https://github.com/purple-computer/purpleume-examples/tree/main/wordpress-plugin
 * Description:       Puts purpleUMe video rooms on your pages with a shortcode or a block. Signed-in users join; the roles you choose publish their camera and microphone, the others watch.
 * Version:           0.1.0
 * Requires at least: 6.7
 * Requires PHP:      8.3
 * Author:            Purple Computer, Inc.
 * Author URI:        https://purpleume.com/
 * License:           Apache-2.0
 * License URI:       https://www.apache.org/licenses/LICENSE-2.0
 * Text Domain:       purpleume-video-rooms
 *
 * @package PurpleumeVideoRooms
 */

declare(strict_types=1);

namespace PurpleumeVideoRooms;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const VERSION     = '0.1.0';
const PLUGIN_FILE = __FILE__;

// vendor/ is in the plugin zip (bin/build-zip.sh). Copied from the repository
// without the build, it is missing: say so instead of failing with a fatal error.
if ( ! is_readable( __DIR__ . '/vendor/autoload.php' ) || ! is_readable( __DIR__ . '/assets/vendor/purpleume-rtc/index.js' ) ) {
	add_action(
		'admin_notices',
		static function (): void {
			echo '<div class="notice notice-error"><p>';
			echo esc_html__( 'purpleUMe Video Rooms is missing its libraries. Install the plugin from the zip that bin/build-zip.sh makes, or run that script and copy build/purpleume-video-rooms.', 'purpleume-video-rooms' );
			echo '</p></div>';
		}
	);
	return;
}

require_once __DIR__ . '/vendor/autoload.php';
require_once __DIR__ . '/includes/class-settings.php';
require_once __DIR__ . '/includes/class-room.php';
require_once __DIR__ . '/includes/class-token-route.php';
require_once __DIR__ . '/includes/class-webhook-route.php';

Settings::register();
Room::register();
Token_Route::register();
Webhook_Route::register();
