package com.example.tokenendpoint;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.example.tokenendpoint.PurpleumeToken.Claims;
import com.example.tokenendpoint.PurpleumeToken.Grants;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.Signature;
import java.security.spec.EdECPoint;
import java.security.spec.EdECPublicKeySpec;
import java.security.spec.NamedParameterSpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The signer against the test vectors of the purpleUMe SDKs (copied from
 * sdk/go/testdata): key material, seed, header, payload and the whole token,
 * byte for byte, and the signature checked with the vector's public key.
 */
class PurpleumeTokenTest {
  private static final JsonMapper JSON = new JsonMapper();

  static Stream<Arguments> vectors() throws IOException {
    var out = new ArrayList<Arguments>();
    for (var file : List.of("token_vectors.json", "extra_token_vectors.json")) {
      try (InputStream in = PurpleumeTokenTest.class.getResourceAsStream("/testdata/" + file)) {
        for (JsonNode v : JSON.readTree(in).get("vectors")) out.add(Arguments.of(v.get("name").asString(), v));
      }
    }
    return out.stream();
  }

  private static String str(JsonNode n, String name) {
    return n.has(name) ? n.get(name).asString() : null;
  }

  private static Boolean flag(JsonNode n, String name) {
    return n.has(name) ? n.get(name).asBoolean() : null;
  }

  private static Claims claimsOf(JsonNode c) {
    Grants grants = null;
    if (c.has("grants")) {
      var g = c.get("grants");
      List<String> sources = null;
      if (g.has("sources")) {
        sources = new ArrayList<>();
        for (JsonNode s : g.get("sources")) sources.add(s.asString());
      }
      grants = new Grants(flag(g, "publish"), flag(g, "subscribe"), sources, flag(g, "message"));
    }
    return new Claims(str(c, "iss"), str(c, "aud"), str(c, "sub"), str(c, "jti"),
        c.get("iat").asLong(), c.get("nbf").asLong(), c.get("exp").asLong(), str(c, "room"), str(c, "region"),
        str(c, "name"), str(c, "metadata"), grants, flag(c, "moderation"), str(c, "maxResolution"), str(c, "moderationMode"));
  }

  @ParameterizedTest(name = "{0}")
  @MethodSource("vectors")
  void matchesTheVector(String name, JsonNode v) throws Exception {
    var secret = str(v, "secret");
    var c = v.get("claims");
    assertEquals(str(c, "iss"), PurpleumeToken.keyIdFromSecret(secret));
    if (v.has("keyMaterialHex")) {
      assertEquals(str(v, "keyMaterialHex"), HexFormat.of().formatHex(PurpleumeToken.keyMaterial(secret)));
      assertEquals(str(v, "ed25519SeedHex"), HexFormat.of().formatHex(PurpleumeToken.signingSeed(secret)));
      assertEquals(str(v, "headerJson"), PurpleumeToken.headerJson(str(c, "iss")));
    }
    assertEquals(str(v, "payloadJson"), PurpleumeToken.payloadJson(claimsOf(c)));
    var token = PurpleumeToken.signClaims(secret, claimsOf(c));
    assertEquals(str(v, "token"), token);
    if (v.has("publicKey")) assertTrue(verifies(token, str(v, "publicKey")), "signature verifies with the vector's public key");
  }

  /** Checks a token's signature with a raw Ed25519 public key (base64url), as the media servers do. */
  static boolean verifies(String token, String publicKey) throws Exception {
    var raw = Base64.getUrlDecoder().decode(publicKey);
    // RFC 8032 encoding: y little-endian, the top bit of the last byte is the parity of x.
    boolean xOdd = (raw[31] & 0x80) != 0;
    raw[31] &= 0x7f;
    var be = new byte[32];
    for (int i = 0; i < 32; i++) be[i] = raw[31 - i];
    var key = KeyFactory.getInstance("Ed25519")
        .generatePublic(new EdECPublicKeySpec(NamedParameterSpec.ED25519, new EdECPoint(xOdd, new BigInteger(1, be))));
    var dot = token.lastIndexOf('.');
    var verifier = Signature.getInstance("Ed25519");
    verifier.initVerify(key);
    verifier.update(token.substring(0, dot).getBytes(StandardCharsets.US_ASCII));
    return verifier.verify(Base64.getUrlDecoder().decode(token.substring(dot + 1)));
  }

  @Test
  void refusesASecretOfTheWrongShape() {
    assertThrows(IllegalArgumentException.class, () -> PurpleumeToken.keyIdFromSecret("pum_sk_nope"));
    assertThrows(IllegalArgumentException.class, () -> PurpleumeToken.keyIdFromSecret(null));
  }
}
