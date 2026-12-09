ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

# A made-up API key secret (the one of the SDKs' test vectors): the tests make
# no request to purpleUMe.
TEST_SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8".freeze
TEST_WEBHOOK_SECRET = "whsec_test_0123456789abcdef".freeze

# Stands in for purpleUMe's REST API: records each request and answers with
# the next queued [status, body], or 204.
class FakePurpleume
  attr_reader :requests

  def initialize
    @requests = []
    @answers = []
  end

  def answer(status, body = "")
    @answers << [status, body]
  end

  def call(method, url, headers, body)
    @requests << { method: method, url: url, headers: headers, body: body && JSON.parse(body) }
    @answers.shift || [204, ""]
  end
end

module ActiveSupport
  class TestCase
    setup do
      @env_before = ENV.to_h
      ENV["PURPLEUME_API_SECRET"] = TEST_SECRET
      ENV["PURPLEUME_WEBHOOK_SECRET"] = TEST_WEBHOOK_SECRET
      Rails.cache.clear
      @purpleume = FakePurpleume.new
      Purpleume::Client.transport = @purpleume
    end

    teardown do
      ENV.replace(@env_before)
      Purpleume::Client.transport = Purpleume::Client.method(:net_http)
    end

    # The claims of a token, without checking its signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end
