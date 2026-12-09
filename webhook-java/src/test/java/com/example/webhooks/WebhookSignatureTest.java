package com.example.webhooks;

import static com.example.webhooks.WebhookSignature.Result.EXPIRED;
import static com.example.webhooks.WebhookSignature.Result.FORMAT;
import static com.example.webhooks.WebhookSignature.Result.MISMATCH;
import static com.example.webhooks.WebhookSignature.Result.OK;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;

class WebhookSignatureTest {
  static final String SECRET = "whsec_test_secret_for_the_tests";
  static final Instant NOW = Instant.ofEpochSecond(1_794_700_800L);
  static final byte[] BODY = "{\"id\":\"evt_1\",\"type\":\"webhook.test\",\"created\":1794700800,\"data\":{}}".getBytes(StandardCharsets.UTF_8);

  static String header(String secret, long t, byte[] body) {
    return "t=" + t + ",v1=" + HexFormat.of().formatHex(WebhookSignature.sign(secret, t, body));
  }

  @Test
  void theDocumentedFormula() throws Exception {
    // HMAC-SHA256(secret, "<t>.<raw body>") in hex, computed here without the class under test.
    var mac = javax.crypto.Mac.getInstance("HmacSHA256");
    mac.init(new javax.crypto.spec.SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    var hex = HexFormat.of().formatHex(mac.doFinal(("1794700800." + new String(BODY, StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8)));
    assertEquals(OK, WebhookSignature.verify(BODY, "t=1794700800,v1=" + hex, SECRET, NOW));
  }

  @Test
  void eitherOfTwoSignaturesWhileTheSecretIsRotated() {
    var other = header("whsec_old", NOW.getEpochSecond(), BODY).split(",")[1];
    assertEquals(OK, WebhookSignature.verify(BODY, header(SECRET, NOW.getEpochSecond(), BODY) + "," + other, SECRET, NOW));
    assertEquals(OK, WebhookSignature.verify(BODY, "t=" + NOW.getEpochSecond() + "," + other + ", " + header(SECRET, NOW.getEpochSecond(), BODY).split(",")[1], SECRET, NOW));
  }

  @Test
  void anotherSecretOrAnotherBodyIsAMismatch() {
    assertEquals(MISMATCH, WebhookSignature.verify(BODY, header("whsec_other", NOW.getEpochSecond(), BODY), SECRET, NOW));
    // The same JSON written again with a space: other bytes, no match.
    var reencoded = new String(BODY, StandardCharsets.UTF_8).replace(",", ", ").getBytes(StandardCharsets.UTF_8);
    assertEquals(MISMATCH, WebhookSignature.verify(reencoded, header(SECRET, NOW.getEpochSecond(), BODY), SECRET, NOW));
  }

  @Test
  void fiveMinutesEitherWay() {
    long t = NOW.getEpochSecond();
    assertEquals(OK, WebhookSignature.verify(BODY, header(SECRET, t - 300, BODY), SECRET, NOW));
    assertEquals(OK, WebhookSignature.verify(BODY, header(SECRET, t + 300, BODY), SECRET, NOW));
    assertEquals(EXPIRED, WebhookSignature.verify(BODY, header(SECRET, t - 301, BODY), SECRET, NOW));
    assertEquals(EXPIRED, WebhookSignature.verify(BODY, header(SECRET, t + 301, BODY), SECRET, NOW));
  }

  @Test
  void malformedHeaders() {
    for (var h : new String[] {null, "", "v1=abcd", "t=1794700800", "t=x,v1=ab", "t=1794700800,v1=zz", "garbage"}) {
      assertEquals(FORMAT, WebhookSignature.verify(BODY, h, SECRET, NOW), String.valueOf(h));
    }
  }
}
