# frozen_string_literal: true

require "test_helper"

# The local signing must produce exactly the tokens of the server SDKs' vectors.
class TokenVectorsTest < Minitest::Test
  VECTORS.each do |v|
    define_method("test_vector_#{v["name"].tr("-", "_")}") do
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

  def test_mint_token_times_and_region
    c = claims_of(PurpleumeToken.mint_token(SECRET, room: "lobby", identity: "user-42", now: 1_794_700_800))
    assert_equal [1_794_700_800, 1_794_701_400, "global", "rtc"], c.values_at("iat", "exp", "region", "aud")
  end

  def test_mint_token_refuses_bad_input
    assert_raises(ArgumentError) { PurpleumeToken.mint_token("pum_sk_nope", room: "a", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(SECRET, room: "no spaces", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(SECRET, room: "a", identity: "b", ttl: 30) }
  end
end
