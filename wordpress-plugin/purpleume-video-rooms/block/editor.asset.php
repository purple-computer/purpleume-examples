<?php
/**
 * Dependencies of editor.js. A build tool would write this file; editor.js is
 * plain JavaScript, so it is written by hand.
 *
 * @package PurpleumeVideoRooms
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

return array(
	'dependencies' => array( 'wp-blocks', 'wp-block-editor', 'wp-components', 'wp-element', 'wp-i18n' ),
	'version'      => '0.1.0',
);
