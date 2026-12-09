# The settings and the REST client, read from the environment. The API key
# secret stays on the server: it signs tokens and calls the REST API.
module Purpleume
  class MissingSetting < StandardError; end

  mattr_writer :api, :calls

  module_function

  def api_secret
    ENV.fetch("PURPLEUME_API_SECRET", "").presence or
      raise MissingSetting, "Set PURPLEUME_API_SECRET in .env (see .env.example)."
  end

  def webhook_secret = ENV.fetch("PURPLEUME_WEBHOOK_SECRET", "")

  # The start of every call's room name (call when empty).
  def room_prefix
    prefix = ENV.fetch("ROOM_PREFIX", "").presence || "call"
    unless prefix.match?(/\A[a-z0-9][a-z0-9-]{0,50}\z/)
      raise MissingSetting, "ROOM_PREFIX may hold only lowercase letters, digits and hyphens."
    end

    prefix
  end

  # The tests put stand-ins here.
  def api = @@api ||= PurpleumeApi.new(api_secret)

  def calls = @@calls ||= CallStore.new(room_prefix: room_prefix)
end
