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

  def webhook_secret = ENV.fetch("PURPLEUME_WEBHOOK_SECRET", "")

  # The room everyone joins.
  def room = ENV.fetch("WEBINAR_ROOM", "").presence || "webinar"

  # The presenters' passcode: a stand-in for your sign-in.
  def presenter_passcode
    passcode = ENV.fetch("PRESENTER_PASSCODE", "")
    if passcode.length < 12
      raise MissingSetting, "Set PRESENTER_PASSCODE to at least 12 characters in .env (see .env.example)."
    end

    passcode
  end

  # The tests put a stand-in here.
  def api = @@api ||= PurpleumeApi.new(api_secret)
end
