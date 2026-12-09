# Made-up secrets: the one of the SDK test vectors, and a webhook secret.
# Nothing here sends a request to purpleUMe.
ENV["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
ENV["PURPLEUME_WEBHOOK_SECRET"] = "whsec_test-only-webhook-secret"
ENV["ROOM_PREFIX"] = "call"
ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# Stands in for purpleUMe's REST API and records what was asked.
class FakeApi
  attr_reader :requests

  def initialize(fail_with: nil)
    @requests = []
    @fail_with = fail_with
  end

  def remove_participant(room, identity, ban: false)
    @requests << [:remove, room, identity, ban]
    raise @fail_with if @fail_with
  end

  def close_room(room)
    @requests << [:close, room]
    raise @fail_with if @fail_with
  end
end

module ActiveSupport
  class TestCase
    setup do
      Rails.cache.clear
      Purpleume.calls = nil
      Purpleume.api = @api = FakeApi.new
    end

    # The claims of a token, without checking the signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end
