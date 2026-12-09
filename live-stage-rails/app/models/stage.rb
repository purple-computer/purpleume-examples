# The tokens of the stage, and sending a guest back, with the API key secret.
class Stage
  # The host's identity when they go live from the browser.
  HOST_IDENTITY = "host"
  # The identity of a broadcast from OBS over WHIP.
  STUDIO_IDENTITY = "studio"
  # Seconds a browser token can be used to join; people already in the room stay.
  TOKEN_TTL = 600
  # How long OBS can connect with a WHIP token.
  WHIP_HOURS = 4
  WHIP_SERVER = "https://global.rtc.purpleume.com/whip"

  attr_reader :room

  def initialize(api_secret, store, room: ENV["ROOM_NAME"].presence || "live-stage")
    @api_secret = api_secret
    @store = store
    @room = room
  end

  # purpleume:excerpt start
  # A viewer's token, decided by the server from what the store says: a
  # view-only token in the audience, a token that can publish on stage.
  def viewer_token(viewer)
    name = viewer["name"].presence || "Guest"
    if viewer["state"] == "stage"
      return Purpleume::Token.mint(
        @api_secret,
        room: room,
        identity: viewer["stage_identity"], # new for each turn on stage
        name: name,
        ttl: TOKEN_TTL,
        # Written out: a token without grants allows everything.
        grants: { publish: true, subscribe: true, sources: %w[camera microphone], message: false },
        # Moderate this guest's video, whatever the project's default is.
        moderation: true
      )
    end

    # Watch only: no track of any source can be published.
    Purpleume::Token.mint(@api_secret, room: room, identity: viewer["id"], name: name, ttl: TOKEN_TTL,
                          grants: { publish: false, subscribe: true, sources: [], message: false })
  end
  # purpleume:excerpt end

  # Sends a guest back to the audience: the store first, so that the token
  # their page asks for next is view-only, then out of the room. With
  # ban: true the stage identity cannot join again until its token expires,
  # so the stage token the page still holds is of no use.
  def send_to_audience(viewer_id)
    identity = @store.send_back(viewer_id) or return false
    begin
      Purpleume::Client.new(@api_secret).remove_participant(room, identity, ban: true)
    rescue Purpleume::Client::ApiError => e
      # not_found: they had already left the room, or never joined it.
      raise unless e.code == "not_found"
    end
    true
  end

  # The host's token for the browser, to go live with the camera and to see the stage.
  def host_token
    Purpleume::Token.mint(@api_secret, room: room, identity: HOST_IDENTITY, name: "Host", ttl: TOKEN_TTL,
                          grants: { publish: true, subscribe: true, sources: %w[camera microphone], message: false }, moderation: true)
  end

  # The token for OBS over WHIP. It is the stream key: OBS uses it every time
  # it connects, so it lasts the whole broadcast instead of 10 minutes.
  def whip_token
    Purpleume::Token.mint(
      @api_secret,
      room: room,
      identity: STUDIO_IDENTITY, # one encoder at a time: a second one replaces the first
      name: "Host",
      ttl: WHIP_HOURS * 3600,
      grants: { publish: true, subscribe: false, sources: %w[camera microphone], message: false },
      moderation: true
    )
  end
end
