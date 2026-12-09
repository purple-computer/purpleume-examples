ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# A made-up secret in the right format (from the SDKs' test vectors): these
# tests never call purpleUMe.
SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"

module PurpleumeSettings
  DEFAULTS = {
    api_secret: SECRET, token_mode: "local", host_passcode: "host passcode 123",
    viewer_passcode: "viewer passcode 456", rooms: %w[lobby standup.daily], api_transport: nil
  }.freeze

  def setup
    super
    @saved = DEFAULTS.keys.to_h { |k| [k, settings[k]] }
    DEFAULTS.each { |k, v| settings[k] = v }
  end

  def teardown
    @saved.each { |k, v| settings[k] = v }
    super
  end

  def settings = Rails.configuration.x.purpleume

  # The claims of a token, without checking the signature.
  def claims_of(token)
    JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
  end
end
