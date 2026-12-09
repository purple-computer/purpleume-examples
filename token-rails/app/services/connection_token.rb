# frozen_string_literal: true

# The one place that issues a connection token: the grants of each role, and
# either local signing or POST /v1/tokens, chosen by PURPLEUME_TOKEN_MODE.
# It takes a user and a room rather than a request, so a job or a console
# command can issue a token the same way.
class ConnectionToken
  # purpleume:excerpt start
  # Seconds a token can be used to join. People already in the call stay
  # connected after that; the page's getToken asks again when it reconnects.
  TTL = 600

  # What each role may do. Written out in full: anything left out of grants
  # is allowed. The page has no chat, so nobody gets the message grant.
  GRANTS = {
    "host" => { publish: true, subscribe: true, sources: %w[camera microphone screen], message: false },
    "viewer" => { publish: false, subscribe: true, sources: [], message: false }
  }.freeze

  def self.issue(user:, room:)
    config = Rails.configuration.x.purpleume
    # The identity, the name and the grants come from the session, never from the request.
    args = { room:, identity: user.id, name: user.name, ttl: TTL, grants: GRANTS.fetch(user.role) }

    if config.token_mode == "api"
      # One HTTP call: purpleUMe signs the token and checks the account and the region.
      PurpleumeApi.new(config.api_secret, transport: config.api_transport).create_token(**args)
    else
      # No network: an Ed25519 signature with a key derived from the secret.
      PurpleumeToken.mint_token(config.api_secret, **args)
    end
  end
  # purpleume:excerpt end
end
