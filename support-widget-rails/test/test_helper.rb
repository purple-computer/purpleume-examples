# Made-up settings: the secret of the SDK test vectors. Nothing here sends a
# request to purpleUMe.
ENV["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
ENV["AGENT_PASSCODE"] = "agent passcode 123"
ENV["ALLOWED_ORIGINS"] = "https://www.example.com, http://127.0.0.1:5500/"
ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# Stands in for purpleUMe's REST API and records what was asked.
class FakeApi
  attr_reader :requests

  def initialize = @requests = []

  def close_room(room) = @requests << [:close, room]
end

module ActiveSupport
  class TestCase
    setup do
      Rails.cache.clear
      Purpleume.api = @api = FakeApi.new
    end

    # The claims of a token, without checking the signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end
