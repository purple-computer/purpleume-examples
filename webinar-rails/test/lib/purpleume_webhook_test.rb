require "test_helper"

class PurpleumeWebhookTest < ActiveSupport::TestCase
  DATA = JSON.parse(Rails.root.join("test/fixtures/files/signature_vectors.json").read)

  DATA["vectors"].each do |v|
    test "vector #{v["name"]}" do
      body = v["body"].b
      assert_equal v["header"], PurpleumeWebhook.sign(body, v["secrets"], v["timestamp"])
      v["secrets"].each do |secret|
        assert PurpleumeWebhook.verify(body, v["header"], secret, now: v["timestamp"])
      end
    end
  end

  test "refuses another secret, a changed body, an old time and a bad header" do
    v = DATA["vectors"].first
    body, header, t = v["body"], v["header"], v["timestamp"]
    reason = ->(&blk) { assert_raises(PurpleumeWebhook::Invalid, &blk).message }
    assert_equal "mismatch", reason.call { PurpleumeWebhook.verify(body, header, "whsec_other", now: t) }
    reencoded = JSON.pretty_generate(JSON.parse(body))
    assert_equal "mismatch", reason.call { PurpleumeWebhook.verify(reencoded, header, v["secrets"][0], now: t) }
    assert_equal "mismatch", reason.call { PurpleumeWebhook.verify(body + " ", header, v["secrets"][0], now: t) }
    assert_equal "expired", reason.call { PurpleumeWebhook.verify(body, header, v["secrets"][0], now: t + 301) }
    assert_equal "expired", reason.call { PurpleumeWebhook.verify(body, header, v["secrets"][0], now: t - 301) }
    PurpleumeWebhook.verify(body, header, v["secrets"][0], now: t + 300)
    assert_equal "format", reason.call { PurpleumeWebhook.verify(body, nil, v["secrets"][0], now: t) }
    assert_equal "format", reason.call { PurpleumeWebhook.verify(body, "v1=abc", v["secrets"][0], now: t) }
  end
end
