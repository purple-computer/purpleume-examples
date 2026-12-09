require "test_helper"

# The local signing against the test vectors of the purpleUMe SDKs: the same
# token, byte for byte.
class PurpleumeTokenTest < ActiveSupport::TestCase
  VECTORS = %w[token_vectors.json extra_token_vectors.json].flat_map do |f|
    JSON.parse(file_fixture(f).read)["vectors"]
  rescue NoMethodError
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

  test "refuses bad input" do
    secret = VECTORS.first["secret"]
    assert_raises(ArgumentError) { PurpleumeToken.mint_token("pum_sk_nope", room: "a", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(secret, room: "no spaces", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(secret, room: "a", identity: "b", ttl: 30) }
  end
end
