# frozen_string_literal: true

require "openssl"
require "securerandom"

# Signs a purpleUMe connection token without an SDK, with Ruby's openssl
# (OpenSSL 3 has Ed25519). The four steps of /docs/concepts/, in order: the key
# id from the secret, the Ed25519 seed from two HMACs, the header and claims
# written as JSON by hand (so that the bytes are those of the SDKs), and the
# signature. test/lib/purpleume_token_test.rb checks every step against
# the SDKs' test vectors in test/fixtures/files/.
module PurpleumeToken
  # pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
  SECRET_RE = /\Apum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}\z/
  ROOM_RE = /\A[A-Za-z0-9_.:-]{1,128}\z/
  IDENTITY_RE = /\A[A-Za-z0-9_.:@-]{1,128}\z/
  # A raw 32-byte Ed25519 seed becomes a key OpenSSL accepts once it is wrapped
  # in this PKCS#8 prefix (RFC 8410).
  PKCS8_PREFIX = ["302e020100300506032b657004220420"].pack("H*")
  SHORT = { '"' => '\"', "\\" => "\\\\", "\b" => "\\b", "\t" => "\\t",
            "\n" => "\\n", "\f" => "\\f", "\r" => "\\r" }.freeze

  module_function

  def valid_secret?(secret) = SECRET_RE.match?(secret.to_s)

  # Step 1: the API key id, which goes in the header (kid) and in iss.
  def key_id_from_secret(secret)
    m = SECRET_RE.match(secret.to_s)
    raise ArgumentError, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)" unless m

    "key_#{m[1]}"
  end

  def key_material(secret)
    OpenSSL::HMAC.digest("SHA256", secret, "rtc-token-v1")
  end

  # Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed.
  def signing_seed(secret)
    OpenSSL::HMAC.digest("SHA256", key_material(secret), "rtc-token-ed25519-v1")
  end

  def private_key(secret)
    OpenSSL::PKey.read(PKCS8_PREFIX + signing_seed(secret))
  end

  # The public key the media servers hold, base64url. Only for comparing with the test vectors.
  def public_key(secret)
    b64url(private_key(secret).public_to_der[-32..])
  end

  # Step 3: JSON written by hand. Short escapes for " \ \b \t \n \f \r; other
  # control characters and U+2028, U+2029 as \u and 4 lowercase hex digits;
  # everything else as it is (UTF-8).
  def json_string(str)
    escaped = str.to_s.gsub(/["\\\x00-\x1f  ]/) do |ch|
      SHORT[ch] || format("\\u%04x", ch.ord)
    end
    "\"#{escaped}\""
  end

  # Members in this order, optional ones only when set:
  # iss aud sub jti iat nbf exp room region name metadata
  # grants{publish subscribe sources message} moderation maxResolution moderationMode
  def payload_json(claims)
    c = claims.transform_keys(&:to_s)
    parts = [
      %("iss":#{json_string(c["iss"])}),
      %("aud":#{json_string(c["aud"])}),
      %("sub":#{json_string(c["sub"])}),
      %("jti":#{json_string(c["jti"])}),
      %("iat":#{Integer(c["iat"])}),
      %("nbf":#{Integer(c["nbf"])}),
      %("exp":#{Integer(c["exp"])}),
      %("room":#{json_string(c["room"])}),
      %("region":#{json_string(c["region"])})
    ]
    parts << %("name":#{json_string(c["name"])}) if text?(c["name"])
    parts << %("metadata":#{json_string(c["metadata"])}) if text?(c["metadata"])
    if c["grants"]
      g = c["grants"].transform_keys(&:to_s)
      gp = []
      gp << %("publish":#{g["publish"]}) if bool?(g["publish"])
      gp << %("subscribe":#{g["subscribe"]}) if bool?(g["subscribe"])
      # An empty list is kept: it means nothing may be published.
      gp << %("sources":[#{g["sources"].map { |s| json_string(s) }.join(",")}]) if g["sources"]
      gp << %("message":#{g["message"]}) if bool?(g["message"])
      parts << %("grants":{#{gp.join(",")}})
    end
    parts << %("moderation":#{c["moderation"]}) if bool?(c["moderation"])
    parts << %("maxResolution":#{json_string(c["maxResolution"])}) if text?(c["maxResolution"])
    parts << %("moderationMode":#{json_string(c["moderationMode"])}) if text?(c["moderationMode"])
    "{#{parts.join(",")}}"
  end

  def header_json(key_id)
    %({"alg":"EdDSA","typ":"JWT","kid":#{json_string(key_id)}})
  end

  def b64url(bytes)
    [bytes].pack("m0").tr("+/", "-_").delete("=")
  end

  # Step 4: base64url(header).base64url(payload), signed with Ed25519.
  def sign_claims(secret, claims)
    key_id = key_id_from_secret(secret)
    payload = payload_json(claims.transform_keys(&:to_s).merge("iss" => key_id, "aud" => "rtc"))
    input = "#{b64url(header_json(key_id))}.#{b64url(payload)}"
    "#{input}.#{b64url(private_key(secret).sign(nil, input))}"
  end

  # A token for one participant in one room, valid for ttl seconds (60 to
  # 86400). Optional: name, metadata, grants, maxResolution. Without a region
  # the token is for "global", like the SDKs.
  def mint_token(secret, room:, identity:, ttl: 600, now: Time.now.to_i, **optional)
    raise ArgumentError, "room must be 1-128 characters of A-Z a-z 0-9 _ . : -" unless ROOM_RE.match?(room.to_s)
    raise ArgumentError, "identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -" unless IDENTITY_RE.match?(identity.to_s)
    raise ArgumentError, "ttl must be 60 to 86400 seconds" unless ttl.is_a?(Integer) && ttl.between?(60, 86_400)

    sign_claims(secret, {
      "sub" => identity, "jti" => SecureRandom.hex(16),
      "iat" => now, "nbf" => now, "exp" => now + ttl,
      "room" => room, "region" => "global"
    }.merge(optional.transform_keys(&:to_s)))
  end

  def text?(value) = value.is_a?(String) && !value.empty?
  def bool?(value) = [true, false].include?(value)
end
