require "test_helper"

# lib/purpleume_token.rb against the token test vectors of the purpleUMe SDKs:
# the key id, the derived keys, the header, the claims JSON and the token.
class PurpleumeTokenTest < ActiveSupport::TestCase
  %w[token_vectors.json extra_token_vectors.json].each do |file|
    JSON.parse(File.read(File.expand_path("../fixtures/files/#{file}", __dir__), encoding: "UTF-8"))["vectors"].each do |v|
      test "vector #{v['name']}" do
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
  end

  test "refuses a bad secret, room or ttl" do
    secret = Rails.configuration.x.purpleume.api_secret
    assert_raises(ArgumentError) { PurpleumeToken.mint_token("pum_sk_nope", room: "a", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(secret, room: "no spaces", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(secret, room: "a", identity: "b", ttl: 30) }
  end
end
