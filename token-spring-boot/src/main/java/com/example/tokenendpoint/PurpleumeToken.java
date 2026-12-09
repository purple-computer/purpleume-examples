package com.example.tokenendpoint;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.EdECPrivateKeySpec;
import java.security.spec.NamedParameterSpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Signs a purpleUMe connection token with the JDK alone: HMAC-SHA256 for the
 * key derivation and the JDK's own Ed25519 (Java 15 and later) for the
 * signature. The steps follow the concepts page of the docs, and the tests
 * check them byte for byte against the test vectors of the purpleUMe SDKs.
 */
public final class PurpleumeToken {

  /** What the participant may do. A null member is left out, which allows it. */
  @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
  public record Grants(Boolean publish, Boolean subscribe, List<String> sources, Boolean message) {}

  /** The members of the payload. Null or empty optional members are left out. */
  public record Claims(
      String iss, String aud, String sub, String jti, long iat, long nbf, long exp, String room, String region,
      String name, String metadata, Grants grants, Boolean moderation, String maxResolution, String moderationMode) {}

  // pum_sk_<ULID of the key id>_<43 characters>. The key id is "key_" + that ULID.
  private static final Pattern SECRET = Pattern.compile("pum_sk_([0-7][0-9A-HJKMNP-TV-Z]{25})_[A-Za-z0-9_-]{43}");
  public static final Pattern ROOM = Pattern.compile("[A-Za-z0-9_.:-]{1,128}");
  public static final Pattern IDENTITY = Pattern.compile("[A-Za-z0-9_.:@-]{1,128}");

  private PurpleumeToken() {}

  /** Step 1: the API key id, which goes in the header (kid) and in iss. */
  public static String keyIdFromSecret(String secret) {
    var m = SECRET.matcher(secret == null ? "" : secret);
    if (!m.matches()) throw new IllegalArgumentException("PURPLEUME_API_SECRET is not an API key secret (pum_sk_...)");
    return "key_" + m.group(1);
  }

  public static byte[] keyMaterial(String secret) {
    return hmac(secret.getBytes(StandardCharsets.UTF_8), "rtc-token-v1");
  }

  /** Step 2: HMAC-SHA256(secret, "rtc-token-v1"), then HMAC-SHA256(that, "rtc-token-ed25519-v1") is the seed. */
  public static byte[] signingSeed(String secret) {
    return hmac(keyMaterial(secret), "rtc-token-ed25519-v1");
  }

  private static byte[] hmac(byte[] key, String message) {
    try {
      var mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(key, "HmacSHA256"));
      return mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }

  /**
   * Step 3: JSON written by hand, so that the bytes are the same in every
   * language. Short escapes for " \ \b \t \n \f \r; other control characters
   * and U+2028, U+2029 as a backslash, u and 4 lowercase hex digits;
   * everything else as it is (UTF-8).
   */
  public static String jsonString(String s) {
    var b = new StringBuilder("\"");
    s.codePoints().forEach(c -> {
      switch (c) {
        case '"' -> b.append("\\\"");
        case '\\' -> b.append("\\\\");
        case '\b' -> b.append("\\b");
        case '\t' -> b.append("\\t");
        case '\n' -> b.append("\\n");
        case '\f' -> b.append("\\f");
        case '\r' -> b.append("\\r");
        default -> {
          if (c < 0x20 || c == 0x2028 || c == 0x2029) b.append(String.format("\\u%04x", c));
          else b.appendCodePoint(c);
        }
      }
    });
    return b.append('"').toString();
  }

  /**
   * Members in this order, optional ones only when set: iss aud sub jti iat
   * nbf exp room region name metadata grants{publish subscribe sources
   * message} moderation maxResolution moderationMode.
   */
  public static String payloadJson(Claims c) {
    var parts = new ArrayList<String>(List.of(
        "\"iss\":" + jsonString(c.iss()),
        "\"aud\":" + jsonString(c.aud()),
        "\"sub\":" + jsonString(c.sub()),
        "\"jti\":" + jsonString(c.jti()),
        "\"iat\":" + c.iat(),
        "\"nbf\":" + c.nbf(),
        "\"exp\":" + c.exp(),
        "\"room\":" + jsonString(c.room()),
        "\"region\":" + jsonString(c.region())));
    if (c.name() != null && !c.name().isEmpty()) parts.add("\"name\":" + jsonString(c.name()));
    if (c.metadata() != null && !c.metadata().isEmpty()) parts.add("\"metadata\":" + jsonString(c.metadata()));
    if (c.grants() != null) {
      var g = c.grants();
      var gp = new ArrayList<String>();
      if (g.publish() != null) gp.add("\"publish\":" + g.publish());
      if (g.subscribe() != null) gp.add("\"subscribe\":" + g.subscribe());
      // An empty list is kept: it means nothing may be published.
      if (g.sources() != null) gp.add("\"sources\":[" + String.join(",", g.sources().stream().map(PurpleumeToken::jsonString).toList()) + "]");
      if (g.message() != null) gp.add("\"message\":" + g.message());
      parts.add("\"grants\":{" + String.join(",", gp) + "}");
    }
    if (c.moderation() != null) parts.add("\"moderation\":" + c.moderation());
    if (c.maxResolution() != null && !c.maxResolution().isEmpty()) parts.add("\"maxResolution\":" + jsonString(c.maxResolution()));
    if (c.moderationMode() != null && !c.moderationMode().isEmpty()) parts.add("\"moderationMode\":" + jsonString(c.moderationMode()));
    return "{" + String.join(",", parts) + "}";
  }

  public static String headerJson(String keyId) {
    return "{\"alg\":\"EdDSA\",\"typ\":\"JWT\",\"kid\":" + jsonString(keyId) + "}";
  }

  public static String b64url(byte[] bytes) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
  }

  private static String b64url(String s) {
    return b64url(s.getBytes(StandardCharsets.UTF_8));
  }

  /** Step 4: base64url(header).base64url(payload), signed with Ed25519. iss and aud are set here. */
  public static String signClaims(String secret, Claims c) {
    var keyId = keyIdFromSecret(secret);
    var claims = new Claims(keyId, "rtc", c.sub(), c.jti(), c.iat(), c.nbf(), c.exp(), c.room(), c.region(),
        c.name(), c.metadata(), c.grants(), c.moderation(), c.maxResolution(), c.moderationMode());
    var input = b64url(headerJson(keyId)) + "." + b64url(payloadJson(claims));
    try {
      // The seed is the RFC 8032 private key; the JDK takes it as it is.
      PrivateKey key = KeyFactory.getInstance("Ed25519")
          .generatePrivate(new EdECPrivateKeySpec(NamedParameterSpec.ED25519, signingSeed(secret)));
      var signer = Signature.getInstance("Ed25519");
      signer.initSign(key);
      signer.update(input.getBytes(StandardCharsets.US_ASCII));
      return input + "." + b64url(signer.sign());
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }

  /** A random token id: 16 bytes in hex. */
  public static String newJti() {
    var bytes = new byte[16];
    new java.security.SecureRandom().nextBytes(bytes);
    return HexFormat.of().formatHex(bytes);
  }
}
