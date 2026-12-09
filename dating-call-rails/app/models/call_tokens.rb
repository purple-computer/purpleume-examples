# Connection tokens, signed locally (lib/purpleume_token.rb) without a request
# to purpleUMe.
module CallTokens
  module_function

  # purpleume:excerpt start
  # A token for the room of one call, or nil when this user may not join it:
  # only the two people in the call get one, and only once it was answered.
  # The room and the identity come from the server, never from the browser.
  def for_call(call, user)
    return nil unless call.has?(user) && call.state == Call::ACTIVE

    PurpleumeToken.mint_token(
      Purpleume.api_secret,
      room: call.id,
      identity: user,
      name: Members.name(user),
      ttl: 600, # seconds to join; people already in the call stay connected
      # Written out: a token without grants allows everything.
      grants: { "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false },
      # Moderate this participant's video, whatever the project's default is.
      moderation: true
    )
  end
  # purpleume:excerpt end
end
