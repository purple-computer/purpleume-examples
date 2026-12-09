# frozen_string_literal: true

require "openssl"
require "json"

module Purpleume
  # Checks the Purpleume-Signature header of a webhook delivery, as the
  # webhooks page describes it: "t=<unix seconds>,v1=<hex>[,v1=<hex>]", where
  # v1 is HMAC-SHA256(signing secret, "<t>.<raw body>").
  module Webhook
    class SignatureError < StandardError; end

    Event = Struct.new(:id, :type, :created, :data, keyword_init: true)

    # Deliveries older or newer than this are refused, so that a captured one cannot be replayed later.
    TOLERANCE = 300

    module_function

    # Returns the event, or raises SignatureError. raw_body is the body exactly
    # as it arrived (request.raw_post), not parsed and written again.
    def verify(raw_body, header, secret, now: Time.now.to_i)
      t = nil
      given = []
      header.to_s.split(",").each do |part|
        key, value = part.strip.split("=", 2)
        t = Integer(value, exception: false) if key == "t"
        given << value if key == "v1" && value.to_s.match?(/\A\h{64}\z/)
      end
      raise SignatureError, "malformed signature header" if t.nil? || given.empty?
      raise SignatureError, "timestamp outside the tolerance" if (now - t).abs > TOLERANCE

      expected = sign(secret, t, raw_body)
      raise SignatureError, "signature mismatch" unless given.any? { |v| ActiveSupport::SecurityUtils.secure_compare(v.downcase, expected) }

      body = JSON.parse(raw_body)
      Event.new(id: body["id"], type: body["type"], created: body["created"], data: body["data"] || {})
    rescue JSON::ParserError
      raise SignatureError, "the body is not JSON"
    end

    # The hex HMAC for a timestamp and a body. The tests sign their deliveries with it.
    def sign(secret, t, raw_body)
      OpenSSL::HMAC.hexdigest("SHA256", secret, "#{t}.#{raw_body}")
    end
  end
end
