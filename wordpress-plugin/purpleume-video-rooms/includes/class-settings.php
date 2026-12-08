<?php
/**
 * Settings → purpleUMe: the API key, the region, who may publish, moderation
 * and the webhook signing secret.
 *
 * @package PurpleumeVideoRooms
 */

declare(strict_types=1);

namespace PurpleumeVideoRooms;

use Purpleume\Exception\ValidationException;

use function Purpleume\isValidRegion;
use function Purpleume\keyIdFromSecret;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * The plugin's settings, kept in one option.
 *
 * @phpstan-type Access 'publish'|'watch'|'none'
 * @phpstan-type Options array{api_secret: string, region: string, roles: array<string, Access>, moderation: bool, webhook_secret: string}
 */
final class Settings {

	public const OPTION = 'purpleume_video_rooms';
	public const PAGE   = 'purpleume-video-rooms';

	/** Roles that publish their camera and microphone until the settings say otherwise. Every other role watches. */
	private const PUBLISHING_ROLES = array( 'administrator', 'editor', 'author' );

	public static function register(): void {
		add_action( 'admin_init', array( self::class, 'register_setting' ) );
		add_action( 'admin_menu', array( self::class, 'add_page' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( PLUGIN_FILE ), array( self::class, 'action_links' ) );
	}

	/**
	 * The saved settings with defaults filled in.
	 *
	 * @return Options
	 */
	public static function all(): array {
		$saved = get_option( self::OPTION, array() );
		$saved = is_array( $saved ) ? $saved : array();

		$roles = array();
		foreach ( array_keys( wp_roles()->get_names() ) as $role ) {
			$value          = $saved['roles'][ $role ] ?? null;
			$roles[ $role ] = in_array( $value, array( 'publish', 'watch', 'none' ), true )
				? $value
				: ( in_array( $role, self::PUBLISHING_ROLES, true ) ? 'publish' : 'watch' );
		}

		return array(
			'api_secret'     => is_string( $saved['api_secret'] ?? null ) ? $saved['api_secret'] : '',
			'region'         => is_string( $saved['region'] ?? null ) && isValidRegion( $saved['region'] ) ? $saved['region'] : 'global',
			'roles'          => $roles,
			'moderation'     => (bool) ( $saved['moderation'] ?? true ),
			'webhook_secret' => is_string( $saved['webhook_secret'] ?? null ) ? $saved['webhook_secret'] : '',
		);
	}

	/**
	 * The API key secret. A PURPLEUME_API_SECRET constant in wp-config.php wins
	 * over the setting, so the secret can stay out of the database.
	 */
	public static function api_secret(): string {
		if ( defined( 'PURPLEUME_API_SECRET' ) && is_string( PURPLEUME_API_SECRET ) && '' !== PURPLEUME_API_SECRET ) {
			return PURPLEUME_API_SECRET;
		}
		return self::all()['api_secret'];
	}

	/** The webhook signing secret; a PURPLEUME_WEBHOOK_SECRET constant wins over the setting. */
	public static function webhook_secret(): string {
		if ( defined( 'PURPLEUME_WEBHOOK_SECRET' ) && is_string( PURPLEUME_WEBHOOK_SECRET ) && '' !== PURPLEUME_WEBHOOK_SECRET ) {
			return PURPLEUME_WEBHOOK_SECRET;
		}
		return self::all()['webhook_secret'];
	}

	/**
	 * What a user may do in a room: the most any of their roles allows.
	 *
	 * @return Access
	 */
	public static function access_for( \WP_User $user ): string {
		$roles  = self::all()['roles'];
		$access = 'none';
		foreach ( $user->roles as $role ) {
			$value = $roles[ $role ] ?? 'none';
			if ( 'publish' === $value ) {
				return 'publish';
			}
			if ( 'watch' === $value ) {
				$access = 'watch';
			}
		}
		return $access;
	}

	public static function register_setting(): void {
		register_setting(
			self::PAGE,
			self::OPTION,
			array(
				'type'              => 'array',
				'sanitize_callback' => array( self::class, 'sanitize' ),
				'show_in_rest'      => false,
				'default'           => array(),
			)
		);
	}

	/**
	 * Cleans what the settings form sent. The secret fields are sent empty
	 * unless the administrator typed a new value, so an empty field keeps the
	 * saved secret.
	 *
	 * @param mixed $input The submitted value of the option.
	 * @return Options
	 */
	public static function sanitize( $input ): array {
		$out   = self::all();
		$input = is_array( $input ) ? $input : array();

		$secret = is_string( $input['api_secret'] ?? null ) ? trim( sanitize_text_field( $input['api_secret'] ) ) : '';
		if ( ! empty( $input['api_secret_clear'] ) ) {
			$out['api_secret'] = '';
		} elseif ( '' !== $secret ) {
			try {
				keyIdFromSecret( $secret ); // Throws for anything that is not an API key secret.
				$out['api_secret'] = $secret;
			} catch ( ValidationException ) {
				add_settings_error( self::OPTION, 'api_secret', __( 'That is not an API key secret. Paste the whole secret, starting with pum_sk_. The saved secret was kept.', 'purpleume-video-rooms' ) );
			}
		}

		$region = is_string( $input['region'] ?? null ) ? strtolower( trim( sanitize_text_field( $input['region'] ) ) ) : '';
		if ( '' === $region ) {
			$out['region'] = 'global';
		} elseif ( isValidRegion( $region ) ) {
			$out['region'] = $region;
		} else {
			add_settings_error( self::OPTION, 'region', __( 'The region must be global or a region code such as iad. The saved region was kept.', 'purpleume-video-rooms' ) );
		}

		$roles = is_array( $input['roles'] ?? null ) ? $input['roles'] : array();
		foreach ( array_keys( $out['roles'] ) as $role ) {
			$value = $roles[ $role ] ?? null;
			if ( in_array( $value, array( 'publish', 'watch', 'none' ), true ) ) {
				$out['roles'][ $role ] = $value;
			}
		}

		// Sent by the form as "1" or not at all; a saved value is a bool.
		$out['moderation'] = ! empty( $input['moderation'] );

		$webhook = is_string( $input['webhook_secret'] ?? null ) ? trim( sanitize_text_field( $input['webhook_secret'] ) ) : '';
		if ( ! empty( $input['webhook_secret_clear'] ) ) {
			$out['webhook_secret'] = '';
		} elseif ( '' !== $webhook ) {
			$out['webhook_secret'] = $webhook;
		}

		return $out;
	}

	public static function add_page(): void {
		add_options_page(
			__( 'purpleUMe Video Rooms', 'purpleume-video-rooms' ),
			'purpleUMe',
			'manage_options',
			self::PAGE,
			array( self::class, 'render_page' )
		);
	}

	/**
	 * A Settings link on the Plugins screen.
	 *
	 * @param array<int|string, string> $links The plugin's action links.
	 * @return array<int|string, string>
	 */
	public static function action_links( array $links ): array {
		$url = admin_url( 'options-general.php?page=' . self::PAGE );
		array_unshift( $links, '<a href="' . esc_url( $url ) . '">' . esc_html__( 'Settings', 'purpleume-video-rooms' ) . '</a>' );
		return $links;
	}

	public static function render_page(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$options = self::all();
		$name    = self::OPTION;
		$levels  = array(
			'publish' => __( 'Camera and microphone', 'purpleume-video-rooms' ),
			'watch'   => __( 'Watch only', 'purpleume-video-rooms' ),
			'none'    => __( 'Cannot join', 'purpleume-video-rooms' ),
		);
		?>
		<div class="wrap">
			<h1><?php esc_html_e( 'purpleUMe Video Rooms', 'purpleume-video-rooms' ); ?></h1>
			<p>
				<?php esc_html_e( 'Put a room on a page with the purpleUMe Video Room block or the shortcode [purpleume_room room="lobby"].', 'purpleume-video-rooms' ); ?>
			</p>
			<form method="post" action="options.php" autocomplete="off">
				<?php settings_fields( self::PAGE ); ?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><label for="purpleume-api-secret"><?php esc_html_e( 'API key secret', 'purpleume-video-rooms' ); ?></label></th>
						<td>
							<?php if ( defined( 'PURPLEUME_API_SECRET' ) && '' !== PURPLEUME_API_SECRET ) : ?>
								<p><?php esc_html_e( 'Set by PURPLEUME_API_SECRET in wp-config.php.', 'purpleume-video-rooms' ); ?></p>
							<?php else : ?>
								<input type="password" id="purpleume-api-secret" class="regular-text" name="<?php echo esc_attr( $name ); ?>[api_secret]" value="" autocomplete="new-password" spellcheck="false" placeholder="pum_sk_...">
								<p class="description">
									<?php
									if ( '' !== $options['api_secret'] ) {
										printf(
											/* translators: %s: the id of the saved API key, such as key_01J... */
											esc_html__( 'Saved: the secret of %s. Leave the field empty to keep it.', 'purpleume-video-rooms' ),
											'<code>' . esc_html( self::key_id( $options['api_secret'] ) ) . '</code>'
										);
										echo '<br><label><input type="checkbox" name="' . esc_attr( $name ) . '[api_secret_clear]" value="1"> ' . esc_html__( 'Remove the saved secret', 'purpleume-video-rooms' ) . '</label>';
									} else {
										esc_html_e( 'Create an API key in the purpleUMe dashboard and paste its secret. It stays on this server and is never sent to a browser.', 'purpleume-video-rooms' );
									}
									?>
								</p>
							<?php endif; ?>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="purpleume-region"><?php esc_html_e( 'Region', 'purpleume-video-rooms' ); ?></label></th>
						<td>
							<input type="text" id="purpleume-region" size="12" name="<?php echo esc_attr( $name ); ?>[region]" value="<?php echo esc_attr( $options['region'] ); ?>">
							<p class="description"><?php esc_html_e( 'global lets purpleUMe place each room close to the people in it.', 'purpleume-video-rooms' ); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Who may do what', 'purpleume-video-rooms' ); ?></th>
						<td>
							<fieldset>
								<legend class="screen-reader-text"><?php esc_html_e( 'Who may do what', 'purpleume-video-rooms' ); ?></legend>
								<?php foreach ( wp_roles()->get_names() as $role => $label ) : ?>
									<p>
										<label>
											<select name="<?php echo esc_attr( $name . '[roles][' . $role . ']' ); ?>">
												<?php foreach ( $levels as $value => $text ) : ?>
													<option value="<?php echo esc_attr( $value ); ?>" <?php selected( $options['roles'][ $role ] ?? 'watch', $value ); ?>><?php echo esc_html( $text ); ?></option>
												<?php endforeach; ?>
											</select>
											<?php echo esc_html( translate_user_role( $label ) ); ?>
										</label>
									</p>
								<?php endforeach; ?>
								<p class="description"><?php esc_html_e( 'A user with several roles gets the most any of them allows. Visitors who are not logged in see a link to log in.', 'purpleume-video-rooms' ); ?></p>
							</fieldset>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Moderation', 'purpleume-video-rooms' ); ?></th>
						<td>
							<label>
								<input type="checkbox" name="<?php echo esc_attr( $name ); ?>[moderation]" value="1" <?php checked( $options['moderation'] ); ?>>
								<?php esc_html_e( 'Check every camera and blur or hide what moderation flags', 'purpleume-video-rooms' ); ?>
							</label>
							<p class="description"><?php esc_html_e( 'Turning it off takes effect only if your project allows tokens to override moderation.', 'purpleume-video-rooms' ); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="purpleume-webhook-secret"><?php esc_html_e( 'Webhook signing secret', 'purpleume-video-rooms' ); ?></label></th>
						<td>
							<?php if ( defined( 'PURPLEUME_WEBHOOK_SECRET' ) && '' !== PURPLEUME_WEBHOOK_SECRET ) : ?>
								<p><?php esc_html_e( 'Set by PURPLEUME_WEBHOOK_SECRET in wp-config.php.', 'purpleume-video-rooms' ); ?></p>
							<?php else : ?>
								<input type="password" id="purpleume-webhook-secret" class="regular-text" name="<?php echo esc_attr( $name ); ?>[webhook_secret]" value="" autocomplete="new-password" spellcheck="false" placeholder="whsec_...">
								<p class="description">
									<?php
									if ( '' !== $options['webhook_secret'] ) {
										esc_html_e( 'Saved. Leave the field empty to keep it.', 'purpleume-video-rooms' );
										echo '<br><label><input type="checkbox" name="' . esc_attr( $name ) . '[webhook_secret_clear]" value="1"> ' . esc_html__( 'Remove the saved secret', 'purpleume-video-rooms' ) . '</label>';
									} else {
										esc_html_e( 'Optional. Add a webhook endpoint in the dashboard with the address below and paste its signing secret.', 'purpleume-video-rooms' );
									}
									?>
								</p>
							<?php endif; ?>
							<p><code><?php echo esc_html( rest_url( 'purpleume/v1/webhook' ) ); ?></code></p>
						</td>
					</tr>
				</table>
				<?php submit_button(); ?>
			</form>
		</div>
		<?php
	}

	/** The key id of a saved secret, which is safe to show. */
	private static function key_id( string $secret ): string {
		try {
			return keyIdFromSecret( $secret );
		} catch ( ValidationException ) {
			return '?';
		}
	}
}
