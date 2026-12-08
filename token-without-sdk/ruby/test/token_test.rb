# frozen_string_literal: true

# ruby test/token_test.rb: checks the token against the test vectors, and POST /token.

require "minitest/autorun"
require "json"
require_relative "../issue"

TESTDATA = File.expand_path("../../testdata", __dir__)
VECTORS = %w[token_vectors.json extra_token_vectors.json].flat_map do |f|
  JSON.parse(File.read(File.join(TESTDATA, f), encoding: "UTF-8"))["vectors"]
end
SECRET = VECTORS.first["secret"]
PASSCODE = "correct horse battery"

def claims_of(token)
  part = token.split(".")[1]
  JSON.parse(part.tr("-_", "+/").ljust((part.length + 3) / 4 * 4, "=").unpack1("m0"))
end

class VectorTest < Minitest::Test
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
end

class MintTest < Minitest::Test
  def test_times_and_region
    c = claims_of(PurpleumeToken.mint_token(SECRET, room: "standup", identity: "user-42", now: 1_794_700_800))
    assert_equal [1_794_700_800, 1_794_701_400, "global"], [c["iat"], c["exp"], c["region"]]
  end

  def test_refuses_bad_input
    assert_raises(ArgumentError) { PurpleumeToken.mint_token("pum_sk_nope", room: "a", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(SECRET, room: "no spaces", identity: "b") }
    assert_raises(ArgumentError) { PurpleumeToken.mint_token(SECRET, room: "a", identity: "b", ttl: 30) }
  end
end

class IssueTest < Minitest::Test
  def test_needs_the_passcode
    assert_equal 401, Issue.call(JSON.generate(room: "standup", passcode: "wrong passcode!"), SECRET, PASSCODE)[0]
    assert_equal 400, Issue.call("not json", SECRET, PASSCODE)[0]
    assert_equal 400, Issue.call(JSON.generate(room: "bad room", passcode: PASSCODE), SECRET, PASSCODE)[0]
  end

  def test_server_chooses_the_identity
    status, body = Issue.call(JSON.generate(room: "standup", passcode: PASSCODE, identity: "admin"), SECRET, PASSCODE)
    assert_equal 200, status
    c = claims_of(body["token"])
    assert_equal "standup", c["room"]
    assert_match(/\Aguest-[0-9a-f]{8}\z/, c["sub"])
    assert_equal body["identity"], c["sub"]
  end

  def test_500_until_configured
    assert_equal 500, Issue.call("{}", "", PASSCODE)[0]
    assert_equal 500, Issue.call("{}", SECRET, "short")[0]
  end
end
