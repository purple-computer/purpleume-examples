<?php
/**
 * Runs when the plugin is deleted from the Plugins screen: removes its settings
 * (with the secrets) and the transients it left behind.
 *
 * @package PurpleumeVideoRooms
 */

declare(strict_types=1);

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'purpleume_video_rooms' );

// Rate limits and the ids of webhook events already handled. They expire by
// themselves; with a persistent object cache they are not in the database.
global $wpdb;
$wpdb->query( // phpcs:ignore WordPress.DB.DirectDatabaseQuery
	$wpdb->prepare(
		"DELETE FROM {$wpdb->options} WHERE option_name LIKE %s OR option_name LIKE %s",
		$wpdb->esc_like( '_transient_purpleume_' ) . '%',
		$wpdb->esc_like( '_transient_timeout_purpleume_' ) . '%'
	)
);
