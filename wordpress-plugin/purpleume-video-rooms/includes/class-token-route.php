<?php
/**
 * POST /wp-json/purpleume/v1/token: a connection token for the logged-in user.
 *
 * @package PurpleumeVideoRooms
 */

declare(strict_types=1);

namespace PurpleumeVideoRooms;

use Purpleume\AccessToken;
use Purpleume\Exception\ValidationException;
use Purpleume\Grants;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The browser says which room on the page it wants; the server decides
 * everything that goes into the token.
 */
final class Token_Route {

	/** Tokens a user may get per minute. Joining takes one; the SDK asks for another when it reconnects. */
	private const LIMIT_PER_MINUTE = 10;

	public static function register(): void {
		add_action( 'rest_api_init', array( self::class, 'register_route' ) );
	}

	public static function register_route(): void {
		register_rest_route(
			'purpleume/v1',
			'/token',
			array(
				'methods'             => 'POST',
				'callback'            => array( self::class, 'handle' ),
				// The REST API counts the login cookie only when the request
				// carries a valid wp_rest nonce (X-WP-Nonce). Without one, the
				// user is logged out here and this check fails.
				'permission_callback' => static fn (): bool|\WP_Error => is_user_logged_in()
					? true
					: new \WP_Error( 'rest_not_logged_in', __( 'Log in to join the video room.', 'purpleume-video-rooms' ), array( 'status' => 401 ) ),
				'args'                => array(
					'room'      => array(
						'type'     => 'string',
						'required' => true,
					),
					'signature' => array(
						'type'     => 'string',
						'required' => true,
						'pattern'  => '^[0-9a-f]{64}$',
					),
				),
			)
		);
	}

	/**
	 * Mints the token.
	 *
	 * @param \WP_REST_Request<array<string, mixed>> $request The request.
	 */
	public static function handle( \WP_REST_Request $request ): \WP_REST_Response|\WP_Error {
		$room      = (string) $request->get_param( 'room' );
		$signature = (string) $request->get_param( 'signature' );
		$user      = wp_get_current_user();

		// Only rooms this site put on a page (see Room::sign).
		if ( ! Room::is_signed( $room, $signature ) ) {
			return new \WP_Error( 'room_not_allowed', __( 'This room is not on this site.', 'purpleume-video-rooms' ), array( 'status' => 403 ) );
		}
		$access = Settings::access_for( $user );
		if ( 'none' === $access ) {
			return new \WP_Error( 'rest_forbidden', __( 'Your account cannot join this video room.', 'purpleume-video-rooms' ), array( 'status' => 403 ) );
		}
		if ( ! self::take_from_quota( $user->ID ) ) {
			return new \WP_Error( 'rate_limited', __( 'Too many requests. Wait a minute and try again.', 'purpleume-video-rooms' ), array( 'status' => 429 ) );
		}
		$secret = Settings::api_secret();
		if ( '' === $secret ) {
			return new \WP_Error( 'not_configured', __( 'Add the API key in Settings → purpleUMe.', 'purpleume-video-rooms' ), array( 'status' => 500 ) );
		}

		// purpleume:excerpt start
		$options = Settings::all();
		$publish = 'publish' === $access;
		try {
			// Signed here, without a request to purpleUMe.
			$token = ( new AccessToken( $secret ) )->mint(
				room: $room,
				identity: 'wp-' . $user->ID,
				region: $options['region'],
				ttl: 600, // Seconds to join; people already in the call stay connected.
				name: mb_substr( $user->display_name, 0, AccessToken::MAX_NAME_LENGTH ),
				// Written out: a token without grants allows everything.
				grants: new Grants(
					publish: $publish,
					subscribe: true,
					sources: $publish ? array( 'camera', 'microphone' ) : array(),
					message: false,
				),
				moderation: $options['moderation'],
			);
		} catch ( ValidationException $e ) {
			// The message names the field and never contains the secret.
			error_log( 'purpleUMe Video Rooms: ' . $e->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
			return new \WP_Error( 'not_configured', __( 'The video room is not set up correctly. See the PHP error log.', 'purpleume-video-rooms' ), array( 'status' => 500 ) );
		}
		// purpleume:excerpt end

		$response = new \WP_REST_Response( array( 'token' => $token ) );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * A fixed window per user in a transient. Two requests at the same instant
	 * can both pass; that is fine for a limit of this kind.
	 */
	private static function take_from_quota( int $user_id ): bool {
		$key    = 'purpleume_rate_' . $user_id;
		$window = get_transient( $key );
		$now    = time();
		if ( ! is_array( $window ) || ! isset( $window['until'], $window['count'] ) || $window['until'] <= $now ) {
			$window = array(
				'until' => $now + MINUTE_IN_SECONDS,
				'count' => 0,
			);
		}
		if ( $window['count'] >= self::LIMIT_PER_MINUTE ) {
			return false;
		}
		++$window['count'];
		set_transient( $key, $window, max( 1, $window['until'] - $now ) );
		return true;
	}
}
