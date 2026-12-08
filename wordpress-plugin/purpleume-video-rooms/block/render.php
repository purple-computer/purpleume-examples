<?php
/**
 * Server-side render of the purpleume/room block. The editor saves only the
 * attributes, so the page always shows what the server decides now.
 *
 * @package PurpleumeVideoRooms
 *
 * @var array<string, mixed> $attributes The block's attributes.
 */

declare(strict_types=1);

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$purpleume_room = is_string( $attributes['room'] ?? null ) ? $attributes['room'] : 'lobby';

echo PurpleumeVideoRooms\Room::render( $purpleume_room, get_block_wrapper_attributes( array( 'class' => 'purpleume-room' ) ) ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Room::render() escapes.
