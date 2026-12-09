# frozen_string_literal: true

require "test_helper"

class SignatureTest < Minitest::Test
  SECRET = "whsec_test_0123456789abcdef"
  BODY = '{"id":"evt_1","type":"webhook.test","created":1796799712,"data":{"message":"hi"}}'
  NOW = 1_796_799_712

  def v1(header) = header.split(",v1=", 2).last

  def test_the_documented_formula
    expected = OpenSSL::HMAC.hexdigest("SHA256", SECRET, "#{NOW}.#{BODY}")
    assert_equal "t=#{NOW},v1=#{expected}", Signature.sign(BODY, SECRET, t: NOW)
    assert Signature.verify!(BODY, "t=#{NOW},v1=#{expected}", SECRET, now: NOW)
  end

  def test_either_v1_of_a_rotation
    old = v1(Signature.sign(BODY, "whsec_old", t: NOW))
    new = v1(Signature.sign(BODY, SECRET, t: NOW))
    assert Signature.verify!(BODY, "t=#{NOW},v1=#{old},v1=#{new}", SECRET, now: NOW)
    assert Signature.verify!(BODY, "t=#{NOW}, v1=#{new}, v1=#{old}", "whsec_old", now: NOW)
  end

  def test_another_secret_or_another_body
    header = Signature.sign(BODY, SECRET, t: NOW)
    assert_rejected(:mismatch) { Signature.verify!(BODY, header, "whsec_other", now: NOW) }
    # The same JSON with one space more: other bytes, so no match.
    assert_rejected(:mismatch) { Signature.verify!(BODY.sub('"id":', '"id": '), header, SECRET, now: NOW) }
  end

  def test_five_minutes_either_way
    header = Signature.sign(BODY, SECRET, t: NOW)
    assert Signature.verify!(BODY, header, SECRET, now: NOW + 300)
    assert Signature.verify!(BODY, header, SECRET, now: NOW - 300)
    assert_rejected(:expired) { Signature.verify!(BODY, header, SECRET, now: NOW + 301) }
    assert_rejected(:expired) { Signature.verify!(BODY, header, SECRET, now: NOW - 301) }
  end

  def test_malformed_headers
    sig = v1(Signature.sign(BODY, SECRET, t: NOW))
    [nil, "", "v1=#{sig}", "t=#{NOW}", "t=abc,v1=#{sig}", "garbage"].each do |header|
      assert_rejected(:format) { Signature.verify!(BODY, header, SECRET, now: NOW) }
    end
    assert_rejected(:mismatch) { Signature.verify!(BODY, "t=#{NOW},v1=not-hex", SECRET, now: NOW) }
  end

  private

  def assert_rejected(reason)
    error = assert_raises(Signature::Rejected) { yield }
    assert_equal reason, error.reason
  end
end
