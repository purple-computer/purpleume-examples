# Connection tokens for one call, signed locally (lib/purpleume_token.rb)
# without a request to purpleUMe.
module CallTokens
  module_function

  # purpleume:excerpt start
  # The token of one side of a call. The room and the identity come from the
  # server: the visitor's widget and the console never name them.
  def mint(ticket, identity:, name:, agent:)
    PurpleumeToken.mint_token(
      Purpleume.api_secret,
      room: Tickets.room_of(ticket["id"]), # a new room for each visitor
      identity: identity, # "visitor-<ticket>" or "agent-<id>"
      name: name,
      ttl: 600, # seconds to join; people already in the call stay connected
      # Written out: a token without grants allows everything. Only the agent
      # may share their screen.
      grants: {
        "publish" => true,
        "subscribe" => true,
        "sources" => agent ? %w[camera microphone screen] : %w[camera microphone],
        "message" => false
      }
    )
  end
  # purpleume:excerpt end
end
