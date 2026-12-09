# frozen_string_literal: true

require "openssl"
require "json"

# Checks the Purpleume-Signature header of a webhook delivery, as the webhooks
# page describes it: "t=<unix seconds>,v1=<hex>[,v1=<hex>]", where v1 is
# HMAC-SHA256(secret, "<t>.<raw body>"). There are two v1 while a rotated
# secret overlaps the old one.
module PurpleumeWebhook
  TOLERANCE = 300 # seconds between t and this server's clock

  class Invalid < StandardError; end

  module_function

  # Returns true, or raises Invalid. raw_body: the bytes exactly as they
  # arrived (request.raw_post), before any JSON parser read them.
  def verify(raw_body, header, secret, now: Time.now.to_i)
    parts = header.to_s.split(",").map { |p| p.strip.split("=", 2) }
    t = parts.find { |k, _| k == "t" }&.last
    candidates = parts.select { |k, _| k == "v1" }.map(&:last)
    raise Invalid, "format" if t.nil? || t !~ /\A\d+\z/ || candidates.empty?
    raise Invalid, "expired" if (now - t.to_i).abs > TOLERANCE

    expected = OpenSSL::HMAC.hexdigest("SHA256", secret, "#{t}.#{raw_body}")
    unless candidates.any? { |hex| hex.bytesize == expected.bytesize && OpenSSL.fixed_length_secure_compare(hex, expected) }
      raise Invalid, "mismatch"
    end

    true
  end

  # The header for a body: what purpleUMe sends. For the tests.
  def sign(raw_body, secrets, timestamp)
    Array(secrets).map { |s| ",v1=#{OpenSSL::HMAC.hexdigest("SHA256", s, "#{timestamp}.#{raw_body}")}" }.unshift("t=#{timestamp}").join
  end
end
