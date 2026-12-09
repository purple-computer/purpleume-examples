# Made-up settings: the secret of the SDK test vectors. Nothing here sends a
# request to purpleUMe.
ENV["PURPLEUME_API_SECRET"] = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"
ENV["HOST_PASSCODE"] = "correct horse battery"
ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
require "rails/test_help"

module ActiveSupport
  class TestCase
    SECRET = ENV["PURPLEUME_API_SECRET"]

    # The claims of a token, without checking the signature.
    def claims_of(token)
      ::JSON.parse(Base64.urlsafe_decode64(token.split(".")[1]))
    end
  end
end
