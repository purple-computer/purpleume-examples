# The settings and the REST client, read from the environment. The API key
# secret stays on the server: it signs tokens and calls the REST API.
module Purpleume
  class MissingSetting < StandardError; end

  mattr_writer :api

  module_function

  def api_secret
    ENV.fetch("PURPLEUME_API_SECRET", "").presence or
      raise MissingSetting, "Set PURPLEUME_API_SECRET in .env (see .env.example)."
  end

  # The passcode of the agent console: a stand-in for your sign-in.
  def agent_passcode
    passcode = ENV.fetch("AGENT_PASSCODE", "")
    raise MissingSetting, "Set AGENT_PASSCODE to at least 12 characters in .env (see .env.example)." if passcode.length < 12

    passcode
  end

  # ALLOWED_ORIGINS: the sites that may embed the widget, as origins
  # (scheme, host and port), from a comma-separated list of URLs.
  def allowed_origins
    ENV.fetch("ALLOWED_ORIGINS", "").split(",").filter_map do |value|
      uri = URI.parse(value.strip)
      next unless %w[http https].include?(uri.scheme) && uri.host

      default = uri.port == (uri.scheme == "https" ? 443 : 80)
      "#{uri.scheme}://#{uri.host}#{":#{uri.port}" unless default}"
    rescue URI::InvalidURIError
      nil
    end
  end

  # The tests put a stand-in here.
  def api = @@api ||= PurpleumeApi.new(api_secret)
end
