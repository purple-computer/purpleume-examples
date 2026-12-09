# frozen_string_literal: true

require "openssl"
require "json"

# Verifies a purpleUMe webhook delivery, without an SDK, as the webhooks page
# describes it: Purpleume-Signature is "t=<unix seconds>,v1=<hex>[,v1=<hex>]",
# v1 is HMAC-SHA256(secret, "<t>.<raw body>"), any v1 may match (two while a
# rotated secret overlaps), compared in constant time, and t must be at most
# 5 minutes from this server's clock.
module PurpleumeWebhook
  TOLERANCE = 300

  class Invalid < StandardError; end

  module_function

  def signature(secret, timestamp, raw_body)
    OpenSSL::HMAC.hexdigest("SHA256", secret, "#{timestamp}.#{raw_body}")
  end

  # True, or raises Invalid with the reason (format, expired, mismatch).
  def verify!(raw_body, header, secret, now: Time.now.to_i)
    parts = header.to_s.split(",").map { |p| p.strip.split("=", 2) }
    t = parts.find { |k, _| k == "t" }&.last
    candidates = parts.select { |k, _| k == "v1" }.map(&:last)
    raise Invalid, "format" unless t&.match?(/\A\d+\z/) && candidates.any?
    raise Invalid, "expired" if (now - t.to_i).abs > TOLERANCE

    expected = signature(secret, t, raw_body)
    unless candidates.any? { |given| given.bytesize == expected.bytesize && OpenSSL.fixed_length_secure_compare(given, expected) }
      raise Invalid, "mismatch"
    end

    true
  end

  # The verified event as a Hash, or raises Invalid (json: not an event).
  def event(raw_body, header, secret, now: Time.now.to_i)
    verify!(raw_body, header, secret, now: now)
    event = JSON.parse(raw_body)
    raise Invalid, "json" unless event.is_a?(Hash) && event["id"].is_a?(String)

    event
  rescue JSON::ParserError
    raise Invalid, "json"
  end
end
