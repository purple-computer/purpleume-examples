# frozen_string_literal: true

# What POST /token answers, without the HTTP part, so the tests can call it.

require "json"
require "openssl"
require "securerandom"
require_relative "token"

module Issue
  module_function

  def same_passcode?(given, expected)
    # Hashing first makes both sides the same length.
    OpenSSL.fixed_length_secure_compare(OpenSSL::Digest::SHA256.digest(given), OpenSSL::Digest::SHA256.digest(expected))
  end

  # body: the request body as text. Returns [status, hash].
  def call(body, secret, passcode)
    return [500, { "error" => "Set ROOM_PASSCODE to at least 12 characters" }] if passcode.to_s.length < 12

    begin
      PurpleumeToken.key_id_from_secret(secret)
    rescue ArgumentError
      return [500, { "error" => "Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)" }]
    end
    req = begin
      JSON.parse(body)
    rescue JSON::ParserError
      nil
    end
    unless req.is_a?(Hash) && req["passcode"].is_a?(String) && req["room"].is_a?(String)
      return [400, { "error" => "Send JSON with room and passcode" }]
    end
    # Who: whoever knows the passcode. Replace this with your own sign-in.
    return [401, { "error" => "Wrong passcode" }] unless same_passcode?(req["passcode"], passcode)
    # Which room: any valid name. Decide this from your own data in your application.
    unless PurpleumeToken::ROOM_RE.match?(req["room"])
      return [400, { "error" => "room must be 1-128 characters of A-Z a-z 0-9 _ . : -" }]
    end

    # The server picks the identity, so nobody can join as someone else.
    identity = "guest-#{SecureRandom.hex(4)}"
    token = PurpleumeToken.mint_token(secret, room: req["room"], identity: identity, ttl: 600)
    [200, { "token" => token, "identity" => identity, "room" => req["room"] }]
  end
end
