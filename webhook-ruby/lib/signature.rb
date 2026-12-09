# frozen_string_literal: true

require "openssl"
require "rack/utils"

# The Purpleume-Signature check, written out as the webhooks page describes it:
# "t=<unix seconds>,v1=<hex>", where v1 is HMAC-SHA256(secret, "<t>.<raw body>").
# While a rotated secret overlaps the old one the header has two v1 values;
# either may match.
module Signature
  TOLERANCE = 300 # seconds between t and the server's clock

  # Raised with :format, :expired or :mismatch.
  class Rejected < StandardError
    attr_reader :reason

    def initialize(reason)
      @reason = reason
      super(reason.to_s.upcase)
    end
  end

  module_function

  # body: the raw bytes as received. now: Unix seconds.
  def verify!(body, header, secret, now: Time.now.to_i)
    t = nil
    candidates = []
    header.to_s.split(",").each do |part|
      key, value = part.strip.split("=", 2)
      t = value if key == "t"
      candidates << value if key == "v1" && value
    end
    raise Rejected, :format unless t&.match?(/\A\d+\z/) && candidates.any?
    raise Rejected, :expired if (now - t.to_i).abs > TOLERANCE

    # t as it was sent: the HMAC covers those characters.
    expected = OpenSSL::HMAC.hexdigest("SHA256", secret, "#{t}.#{body}")
    # secure_compare takes the same time wherever the strings differ.
    raise Rejected, :mismatch unless candidates.any? { |given| Rack::Utils.secure_compare(expected, given.downcase) }

    true
  end

  # The header purpleUMe would send for body: for tests, and for replaying a
  # stored event to your own receiver.
  def sign(body, secret, t: Time.now.to_i)
    "t=#{t},v1=#{OpenSSL::HMAC.hexdigest("SHA256", secret, "#{t}.#{body}")}"
  end
end
