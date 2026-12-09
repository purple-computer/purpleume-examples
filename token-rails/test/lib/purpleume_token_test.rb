require "test_helper"

# Every step of the local signing against the SDKs' test vectors
# (test/fixtures/files/, from the purpleUMe SDKs, Apache-2.0).
class PurpleumeTokenTest < ActiveSupport::TestCase
  VECTORS = %w[token_vectors.json extra_token_vectors.json].flat_map do |f|
    JSON.parse(Rails.root.join("test/fixtures/files", f).read)["vectors"]
  end

  VECTORS.each do |v|
    test "vector #{v["name"]}" do
      t = PurpleumeToken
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

  test "mint: times, region and a fresh jti" do
    secret = VECTORS.first["secret"]
    a = PurpleumeToken.mint_token(secret, room: "standup", identity: "user-42", now: 1_794_700_800)
    b = PurpleumeToken.mint_token(secret, room: "standup", identity: "user-42", now: 1_794_700_800)
    c = JSON.parse(Base64.urlsafe_decode64(a.split(".")[1]))
    assert_equal [1_794_700_800, 1_794_701_400, "global"], [c["iat"], c["exp"], c["region"]]
    assert_not_equal a, b
  end

  test "mint refuses bad input" do
    secret = VECTORS.first["secret"]
    assert_raises(ArgumentError) { PurpleumeToken.mint_token("pum_sk_nope", room: "a", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(secret, room: "no spaces", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(secret, room: "a", identity: "b", ttl: 30) }
  end
end
