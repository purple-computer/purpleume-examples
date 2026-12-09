package com.example.tokenendpoint;

import java.net.URI;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The settings, bound from application.properties, which reads them from
 * environment variables. Empty values do not stop the app from starting (the
 * health check answers either way); the endpoints that need them say what is
 * missing.
 *
 * @param apiSecret     the API key secret (pum_sk_...), PURPLEUME_API_SECRET
 * @param apiBase       the REST API, for TOKEN_MODE=rest
 * @param tokenMode     local (sign in the JVM) or rest (POST /v1/tokens)
 * @param ttl           how long a token can be used to join
 * @param rooms         the rooms of this app; the endpoint refuses any other
 * @param hostPasscode  stand-in for your sign-in: hosts publish
 * @param viewerPasscode stand-in for your sign-in: viewers only watch (empty turns viewers off)
 */
@ConfigurationProperties("purpleume")
public record PurpleumeProperties(
    String apiSecret,
    @DefaultValue("https://api.purpleume.com") URI apiBase,
    @DefaultValue("local") String tokenMode,
    @DefaultValue("10m") Duration ttl,
    @DefaultValue("lobby") List<String> rooms,
    String hostPasscode,
    String viewerPasscode) {

  /** The secret, or a 500 that says what to set. */
  public String requireSecret() {
    if (apiSecret == null || apiSecret.isBlank()) throw new ConfigException("Set PURPLEUME_API_SECRET on the server (see .env.example)");
    return apiSecret.trim();
  }

  public static final class ConfigException extends RuntimeException {
    public ConfigException(String message) {
      super(message);
    }
  }
}
