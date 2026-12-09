# frozen_string_literal: true

require "openssl"
require "securerandom"

module Purpleume
  # Signs purpleUMe connection tokens on this server, with no request to
  # purpleUMe. Ruby has no purpleUMe SDK, so this follows the steps of the
  # concepts page ("Things worth knowing"): an EdDSA (Ed25519) JWT whose key is
  # derived from the API key secret. test/lib/purpleume/token_test.rb checks it
  # against the SDKs' test vectors.
  module Token
    # pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
    SECRET_RE = /\Apum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}\z/
    ROOM_RE = /\A[A-Za-z0-9_.:-]{1,128}\z/
    IDENTITY_RE = /\A[A-Za-z0-9_.:@-]{1,128}\z/
    # A raw 32-byte Ed25519 seed becomes a key OpenSSL accepts once it is
    # wrapped in this PKCS#8 prefix (RFC 8410).
    PKCS8_PREFIX = ["302e020100300506032b657004220420"].pack("H*")
    SHORT = { '"' => '\"', "\\" => "\\\\", "\b" => "\\b", "\t" => "\\t",
              "\n" => "\\n", "\f" => "\\f", "\r" => "\\r" }.freeze

    module_function

    # A token for one participant in one room, valid for ttl seconds (60 to 86400).
    # Optional claims: name:, metadata:, grants: { publish:, subscribe:, sources:, message: },
    # moderation:, maxResolution:.
    def mint(secret, room:, identity:, ttl: 600, now: Time.now.to_i, **optional)
      raise ArgumentError, "room must be 1-128 characters of A-Z a-z 0-9 _ . : -" unless ROOM_RE.match?(room.to_s)
      raise ArgumentError, "identity must be 1-128 characters of A-Z a-z 0-9 _ . : @ -" unless IDENTITY_RE.match?(identity.to_s)
      raise ArgumentError, "ttl must be 60 to 86400 seconds" unless ttl.is_a?(Integer) && ttl.between?(60, 86_400)

      sign_claims(secret, {
        "sub" => identity, "jti" => SecureRandom.hex(16),
        "iat" => now, "nbf" => now, "exp" => now + ttl,
        "room" => room, "region" => "global"
      }.merge(optional.transform_keys(&:to_s)))
    end

    # The API key id, which goes in the header (kid) and in iss.
    def key_id_from_secret(secret)
      m = SECRET_RE.match(secret.to_s)
      raise ArgumentError, "PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)" unless m

      "key_#{m[1]}"
    end

    def key_material(secret)
      OpenSSL::HMAC.digest("SHA256", secret, "rtc-token-v1")
    end

    # HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed.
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

    # JSON written by hand, so that the bytes are the same as the SDKs':
    # short escapes for " \ \b \t \n \f \r; other control characters and
    # U+2028, U+2029 as \u and 4 lowercase hex digits; everything else as it is.
    def json_string(str)
      escaped = str.to_s.gsub(/["\\\x00-\x1f  ]/) do |ch|
        SHORT[ch] || format("\\u%04x", ch.ord)
      end
      "\"#{escaped}\""
    end

    # Members in this order, optional ones only when set: iss aud sub jti iat
    # nbf exp room region name metadata grants{publish subscribe sources message}
    # moderation maxResolution moderationMode
    def payload_json(claims)
      c = claims.transform_keys(&:to_s)
      parts = %w[iss aud sub jti].map { |k| %("#{k}":#{json_string(c[k])}) }
      parts += %w[iat nbf exp].map { |k| %("#{k}":#{Integer(c[k])}) }
      parts << %("room":#{json_string(c["room"])}) << %("region":#{json_string(c["region"])})
      parts << %("name":#{json_string(c["name"])}) if c["name"].present?
      parts << %("metadata":#{json_string(c["metadata"])}) if c["metadata"].present?
      if c["grants"]
        g = c["grants"].transform_keys(&:to_s)
        gp = []
        gp << %("publish":#{g["publish"]}) if [true, false].include?(g["publish"])
        gp << %("subscribe":#{g["subscribe"]}) if [true, false].include?(g["subscribe"])
        # An empty list is kept: it means nothing may be published.
        gp << %("sources":[#{g["sources"].map { |s| json_string(s) }.join(",")}]) if g["sources"]
        gp << %("message":#{g["message"]}) if [true, false].include?(g["message"])
        parts << %("grants":{#{gp.join(",")}})
      end
      parts << %("moderation":#{c["moderation"]}) if [true, false].include?(c["moderation"])
      parts << %("maxResolution":#{json_string(c["maxResolution"])}) if c["maxResolution"].present?
      parts << %("moderationMode":#{json_string(c["moderationMode"])}) if c["moderationMode"].present?
      "{#{parts.join(",")}}"
    end

    def header_json(key_id)
      %({"alg":"EdDSA","typ":"JWT","kid":#{json_string(key_id)}})
    end

    def b64url(bytes)
      [bytes].pack("m0").tr("+/", "-_").delete("=")
    end

    # base64url(header).base64url(payload), signed with Ed25519.
    def sign_claims(secret, claims)
      key_id = key_id_from_secret(secret)
      payload = payload_json(claims.transform_keys(&:to_s).merge("iss" => key_id, "aud" => "rtc"))
      input = "#{b64url(header_json(key_id))}.#{b64url(payload)}"
      "#{input}.#{b64url(private_key(secret).sign(nil, input))}"
    end
  end
end
