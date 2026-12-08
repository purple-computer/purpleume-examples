<?php
/**
 * POST /wp-json/purpleume/v1/webhook: receives purpleUMe webhooks.
 *
 * @package PurpleumeVideoRooms
 */

declare(strict_types=1);

namespace PurpleumeVideoRooms;

use Purpleume\Exception\WebhookSignatureException;
use Purpleume\Webhook;
use Purpleume\WebhookEvent;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Verifies each delivery, skips repeats and turns events into WordPress actions.
 */
final class Webhook_Route {

	/** How long an event id is remembered. purpleUMe retries a delivery for less than that. */
	private const SEEN_FOR = DAY_IN_SECONDS;

	public static function register(): void {
		add_action( 'rest_api_init', array( self::class, 'register_route' ) );
	}

	public static function register_route(): void {
		register_rest_route(
			'purpleume/v1',
			'/webhook',
			array(
				'methods'             => 'POST',
				'callback'            => array( self::class, 'handle' ),
				// Public: the signature is the check.
				'permission_callback' => '__return_true',
			)
		);
	}

	/**
	 * Handles one delivery.
	 *
	 * @param \WP_REST_Request<array<string, mixed>> $request The request.
	 */
	public static function handle( \WP_REST_Request $request ): \WP_REST_Response {
		$secret = Settings::webhook_secret();
		if ( '' === $secret ) {
			error_log( 'purpleUMe Video Rooms: a webhook arrived, but there is no webhook signing secret in Settings → purpleUMe.' ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
			return new \WP_REST_Response( null, 500 );
		}
		try {
			// The signature covers the exact bytes, so verify the raw body
			// (get_body() is php://input), never JSON decoded and encoded again.
			$event = Webhook::verify( $request->get_body(), $request->get_header( 'purpleume_signature' ), $secret );
		} catch ( WebhookSignatureException ) {
			return new \WP_REST_Response( null, 400 );
		}

		if ( self::first_delivery( $event->id ) ) {
			self::dispatch( $event );
		}
		// Answer within 10 seconds; hand slow work to WP-Cron or a queue.
		return new \WP_REST_Response( null, 204 );
	}

	/**
	 * Deliveries can repeat. The id is kept in a transient for a day. Two copies
	 * arriving at the same instant can both pass; if that matters, keep the ids
	 * in a table with a unique index instead.
	 */
	private static function first_delivery( string $event_id ): bool {
		$key = 'purpleume_event_' . md5( $event_id );
		if ( false !== get_transient( $key ) ) {
			return false;
		}
		set_transient( $key, 1, self::SEEN_FOR );
		return true;
	}

	private static function dispatch( WebhookEvent $event ): void {
		$data    = $event->data;
		$user_id = self::user_id( $data );

		/**
		 * Every verified event, once. New event types can appear: ignore types
		 * you do not handle.
		 *
		 * @param WebhookEvent $event   The event.
		 * @param int          $user_id The WordPress user the event is about, or 0.
		 */
		do_action( 'purpleume_webhook_event', $event, $user_id );

		if ( 'moderation.flagged' === $event->type ) {
			error_log( // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				sprintf(
					'purpleUMe moderation.flagged room=%s user=%d category=%s action=%s incident=%s',
					self::text( $data['room']['name'] ?? null ),
					$user_id,
					self::text( $data['category'] ?? null ),
					self::text( $data['action'] ?? null ),
					self::text( $data['incidentId'] ?? null )
				)
			);

			/**
			 * Moderation flagged someone's video. The SDK has already blurred
			 * or hidden it for everyone watching.
			 *
			 * @param array<string, mixed> $data    The event's data: incidentId, room, participant, track, category, score, action, processedIn.
			 * @param int                  $user_id The WordPress user whose video was flagged, or 0.
			 * @param WebhookEvent         $event   The whole event.
			 */
			do_action( 'purpleume_moderation_flagged', $data, $user_id, $event );
		}

		// The account's moderation stopped (reason quota: the Free plan's
		// monthly limit or free allowance is used up; review: the sign-up is
		// under review) or runs again. While it is paused, video follows the
		// project's fail mode without being checked. room is null when no room
		// was open.
		if ( 'moderation.paused' === $event->type || 'moderation.resumed' === $event->type ) {
			error_log( // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log
				sprintf(
					'purpleUMe %s room=%s reason=%s resumes=%s',
					$event->type,
					self::text( $data['room']['name'] ?? null ),
					self::text( $data['reason'] ?? null ),
					self::text( $data['resumesAt'] ?? null )
				)
			);
		}
	}

	/**
	 * The WordPress user id in the identity wp-<id> that the token route gives.
	 *
	 * @param array<string, mixed> $data The event's data.
	 */
	private static function user_id( array $data ): int {
		$identity = $data['participant']['identity'] ?? null;
		return is_string( $identity ) && 1 === preg_match( '/^wp-([1-9][0-9]{0,18})$/D', $identity, $m ) ? (int) $m[1] : 0;
	}

	/** A value from the event for the log, as one line. */
	private static function text( mixed $value ): string {
		return is_scalar( $value ) ? preg_replace( '/[^\x21-\x7e]/', '?', (string) $value ) ?? '' : '-';
	}
}
