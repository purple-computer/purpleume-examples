require "test_helper"

# lib/purpleume_webhook.rb against the webhook signature vectors of the
# purpleUMe SDKs, and the deliveries it must refuse.
class PurpleumeWebhookTest < ActiveSupport::TestCase
  VECTORS = JSON.parse(File.read(File.expand_path("../fixtures/files/signature_vectors.json", __dir__), encoding: "UTF-8"))["vectors"]

  VECTORS.each do |v|
    test "vector #{v['name']}" do
      expected = "t=#{v['timestamp']}" + v["secrets"].map { |s| ",v1=#{PurpleumeWebhook.signature(s, v['timestamp'], v['body'])}" }.join
      assert_equal v["header"], expected
      v["secrets"].each do |secret|
        assert PurpleumeWebhook.verify!(v["body"], v["header"], secret, now: v["timestamp"])
      end
    end
  end

  test "refuses another secret, a changed body, an old or future t, and a malformed header" do
    v = VECTORS.first
    secret = v["secrets"].first
    reason = ->(&blk) { assert_raises(PurpleumeWebhook::Invalid, &blk).message }
    assert_equal "mismatch", reason.call { PurpleumeWebhook.verify!(v["body"], v["header"], "whsec_other", now: v["timestamp"]) }
    assert_equal "mismatch", reason.call { PurpleumeWebhook.verify!(JSON.generate(JSON.parse(v["body"])) + " ", v["header"], secret, now: v["timestamp"]) }
    assert_equal "expired", reason.call { PurpleumeWebhook.verify!(v["body"], v["header"], secret, now: v["timestamp"] + 301) }
    assert_equal "expired", reason.call { PurpleumeWebhook.verify!(v["body"], v["header"], secret, now: v["timestamp"] - 301) }
    assert_equal "format", reason.call { PurpleumeWebhook.verify!(v["body"], nil, secret) }
    assert_equal "format", reason.call { PurpleumeWebhook.verify!(v["body"], "v1=abc", secret) }
    assert PurpleumeWebhook.verify!(v["body"], v["header"], secret, now: v["timestamp"] + 300)
    assert_equal "evt_01JCM4T8Z2Q0V7N3K5R9XB6DYE", PurpleumeWebhook.event(v["body"], v["header"], secret, now: v["timestamp"])["id"]
  end
end
