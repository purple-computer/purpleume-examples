# Made-up settings: the secret of the SDK test vectors. Nothing here sends a
# request to purpleUMe.
ENV["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
ENV["PURPLEUME_WEBHOOK_SECRET"] = "whsec_test_webinar"
ENV["PRESENTER_PASSCODE"] = "presenter passcode 123"
ENV["WEBINAR_ROOM"] = "webinar-test"
ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# Stands in for purpleUMe's REST API and records what was asked. Give it an
# error to answer with.
class FakeApi
  attr_reader :requests

  def initialize(error = nil)
    @requests = []
    @error = error
  end

  def send_message(room, payload, topic:, to: nil)
    @requests << { room:, payload: JSON.parse(payload), topic:, to: }
    raise @error if @error
  end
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

module ActionDispatch
  class IntegrationTest
    # A browser signed in as a presenter.
    def presenter(name = "Mia")
      open_session.tap do |s|
        s.post "/api/presenter/session", params: { passcode: ENV["PRESENTER_PASSCODE"], name: }, as: :json
        assert_equal 200, s.response.status
      end
    end

    # A browser that joined as an attendee.
    def attendee(name = "Ana")
      open_session.tap do |s|
        s.post "/api/attendee", params: { name: }, as: :json
        assert_equal 200, s.response.status
      end
    end

    # The identity in the token of this browser.
    def identity_of(s)
      s.post "/api/token", as: :json
      s.response.parsed_body["identity"]
    end
  end
end
