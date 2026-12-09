package com.example.webhooks;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * The Purpleume-Signature check, as the webhooks page describes it:
 * "t=<unix seconds>,v1=<hex>[,v1=<hex>]", where v1 is
 * HMAC-SHA256(secret, "<t>.<raw body>"). Two v1 values while a rotated secret
 * overlaps the old one; t at most 5 minutes from this server's clock.
 */
public final class WebhookSignature {
  public static final Duration TOLERANCE = Duration.ofMinutes(5);

  public enum Result { OK, FORMAT, EXPIRED, MISMATCH }

  private WebhookSignature() {}

  public static Result verify(byte[] rawBody, String header, String secret, Instant now) {
    if (header == null || header.isBlank()) return Result.FORMAT;
    Long t = null;
    var candidates = new ArrayList<byte[]>();
    for (var part : header.split(",")) {
      var kv = part.trim().split("=", 2);
      if (kv.length != 2) continue;
      try {
        if (kv[0].equals("t")) t = Long.parseLong(kv[1]);
        else if (kv[0].equals("v1")) candidates.add(HexFormat.of().parseHex(kv[1]));
      } catch (IllegalArgumentException e) {
        return Result.FORMAT; // not a number, or not hexadecimal
      }
    }
    if (t == null || candidates.isEmpty()) return Result.FORMAT;
    if (Math.abs(now.getEpochSecond() - t) > TOLERANCE.toSeconds()) return Result.EXPIRED;
    var expected = sign(secret, t, rawBody);
    for (var given : candidates) {
      // Constant time: the comparison takes as long whatever bytes differ.
      if (MessageDigest.isEqual(given, expected)) return Result.OK;
    }
    return Result.MISMATCH;
  }

  /** HMAC-SHA256(secret, "<t>.<raw body>"). */
  public static byte[] sign(String secret, long t, byte[] rawBody) {
    try {
      var mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      mac.update((t + ".").getBytes(StandardCharsets.US_ASCII));
      return mac.doFinal(rawBody);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }
}
