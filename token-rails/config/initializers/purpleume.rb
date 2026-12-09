# Read once at boot. Tests change these values in their setup.
Rails.application.config.x.purpleume.tap do |c|
  # The API key secret (pum_sk_...). It stays on the server.
  c.api_secret = ENV["PURPLEUME_API_SECRET"].to_s
  # "local": sign each token here, without a network call (default).
  # "api": ask POST /v1/tokens for it.
  c.token_mode = ENV["PURPLEUME_TOKEN_MODE"].presence || "local"
  # Stand-ins for your sign-in: a passcode per role.
  c.host_passcode = ENV["HOST_PASSCODE"].to_s
  c.viewer_passcode = ENV["VIEWER_PASSCODE"].to_s
  # The rooms of this app; /rooms/:room_id/token refuses any other.
  c.rooms = ENV.fetch("ROOMS", "lobby").split(",").map(&:strip).reject(&:empty?)
  # How the "api" mode reaches purpleUMe. Tests put a stand-in here.
  c.api_transport = nil
end
