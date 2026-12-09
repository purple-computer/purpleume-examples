require "test_helper"

class Purpleume::WebhookTest < ActiveSupport::TestCase
  BODY = '{"id":"evt_1","type":"moderation.flagged","data":{"room":{"name":"r"}}}'.freeze
  NOW = 1_794_700_800

  def header(t = NOW, body = BODY, secret = TEST_WEBHOOK_SECRET)
    "t=#{t},v1=#{Purpleume::Webhook.sign(secret, t, body)}"
  end

  test "a good signature gives the event" do
    event = Purpleume::Webhook.verify(BODY, header, TEST_WEBHOOK_SECRET, now: NOW)
    assert_equal ["evt_1", "moderation.flagged", "r"], [event.id, event.type, event.data.dig("room", "name")]
  end

  test "one of several v1 values may match, during a secret rotation" do
    other = "v1=#{"0" * 64}"
    assert Purpleume::Webhook.verify(BODY, "t=#{NOW},#{other},#{header.split(",")[1]}", TEST_WEBHOOK_SECRET, now: NOW)
  end

  test "a changed body, another secret, an old timestamp or a broken header is refused" do
    [
      [BODY.sub("r", "x"), header],
      [BODY, header(NOW, BODY, "whsec_other")],
      [BODY, header(NOW - 301)],
      [BODY, nil], [BODY, ""], [BODY, "t=#{NOW}"], [BODY, "v1=abcd"], [BODY, "t=x,v1=#{"0" * 64}"]
    ].each do |body, h|
      assert_raises(Purpleume::Webhook::SignatureError) { Purpleume::Webhook.verify(body, h, TEST_WEBHOOK_SECRET, now: NOW) }
    end
  end
end
