require "test_helper"

# The token signed in Ruby must be byte for byte the one the SDKs make: the
# test vectors come from purpleUMe's SDKs (token_vectors.json).
class Purpleume::TokenTest < ActiveSupport::TestCase
  VECTORS = JSON.parse(Rails.root.join("test/fixtures/files/token_vectors.json").read)["vectors"]

  VECTORS.each do |v|
    test "vector #{v["name"]}" do
      t = Purpleume::Token
      assert_equal v["claims"]["iss"], t.key_id_from_secret(v["secret"])
      if v["keyMaterialHex"]
        assert_equal v["keyMaterialHex"], t.key_material(v["secret"]).unpack1("H*")
        assert_equal v["ed25519SeedHex"], t.signing_seed(v["secret"]).unpack1("H*")
        assert_equal v["publicKey"], t.public_key(v["secret"])
        assert_equal v["headerJson"], t.header_json(v["claims"]["iss"])
      end
      assert_equal v["payloadJson"], t.payload_json(v["claims"])
      assert_equal v["token"], t.sign_claims(v["secret"], v["claims"])
    end
  end

  test "mint sets the times and the region" do
    c = claims_of(Purpleume::Token.mint(TEST_SECRET, room: "standup", identity: "user-42", now: 1_794_700_800))
    assert_equal [1_794_700_800, 1_794_701_400, "global", "rtc"], [c["iat"], c["exp"], c["region"], c["aud"]]
  end

  test "mint refuses a bad secret, room or ttl" do
    assert_raises(ArgumentError) { Purpleume::Token.mint("pum_sk_nope", room: "a", identity: "b") }
    assert_raises(ArgumentError) { Purpleume::Token.mint(TEST_SECRET, room: "no spaces", identity: "b") }
    assert_raises(ArgumentError) { Purpleume::Token.mint(TEST_SECRET, room: "a", identity: "b", ttl: 30) }
  end
end
