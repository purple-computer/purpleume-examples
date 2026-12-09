# Connection tokens for a match, signed on this server (lib/purpleume/token.rb).
module CallToken
  module_function

  # A token for one match: the room and the identity come from the server.
  def mint(api_secret, room:, identity:)
    Purpleume::Token.mint(
      api_secret,
      room: room,
      identity: identity,
      ttl: 600, # seconds to join; people already in the call stay connected
      # Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: %w[camera microphone], message: true },
      # Moderate this participant's video, whatever the project's default is.
      moderation: true
    )
  end
end
