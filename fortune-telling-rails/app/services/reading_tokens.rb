# Connection tokens for a reading's room, signed locally with the API key
# secret (lib/purpleume_token.rb), without a request to purpleUMe.
module ReadingTokens
  # Seconds to join; people already in the call stay connected. The SDK asks
  # for a new one (getToken) when it reconnects, and an ended reading gets none.
  TTL = 300

  module_function

  # The room and the identity come from the reading and the role, never from
  # the browser: two people per room, "reader" and "client".
  def mint(reading, role)
    secret = Rails.configuration.x.purpleume.api_secret
    raise MissingSetting, "Set PURPLEUME_API_SECRET (see .env.example)." if secret.empty?

    PurpleumeToken.mint_token(
      secret,
      room: reading[:room],
      identity: role,
      name: role == "client" ? reading[:client_name] : "Reader",
      ttl: TTL,
      # Written out: a token without grants allows everything.
      grants: { "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false },
      # Moderate this participant's video, whatever the project's default is.
      moderation: true
    )
  end
end
