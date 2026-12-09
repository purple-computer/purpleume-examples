# Connection tokens for a booking, signed on this server (lib/purpleume/token.rb).
module BookingToken
  module_function

  # purpleume:excerpt start
  # A token for the booking's room, or why not. Only for a paid booking, only
  # from five minutes before the start, and never valid past the end. The page
  # passes the token route as getToken, so a reconnect asks again and is
  # checked again. Returns { token: } or { status:, error: }.
  def for_booking(api_secret, booking, role, now)
    decision = Rules.token_decision(booking, now)
    return decision.slice(:status, :error) unless decision[:ok]

    { token: Purpleume::Token.mint(
      api_secret,
      room: booking["room"], # a new room for each booking, made by the server
      identity: role, # two people per room: "consultant" and "client"
      name: role == "client" ? booking["client_name"] : "Consultant",
      ttl: decision[:ttl], # ten minutes, and never past the end of the slot
      # Written out: a token without grants allows everything.
      grants: { publish: true, subscribe: true, sources: %w[camera microphone] },
      # Moderate this participant's video, whatever the project's default is.
      moderation: true
    ) }
  end
  # purpleume:excerpt end
end
