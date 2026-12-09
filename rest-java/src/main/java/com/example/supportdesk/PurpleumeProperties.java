package com.example.supportdesk;

import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The settings, from environment variables through application.properties.
 * Empty values do not stop the app (the health check answers either way);
 * the endpoints that need them answer 500 with what to set.
 *
 * @param apiSecret          the API key secret (pum_sk_...), PURPLEUME_API_SECRET
 * @param apiBase            the REST API
 * @param agentPasscode      stand-in for your agents' sign-in, AGENT_PASSCODE
 * @param supervisorPasscode stand-in for your supervisors' sign-in, SUPERVISOR_PASSCODE
 * @param agentAbsentLimit   a ticket room without an agent for this long is closed
 * @param tokenTtl           how long a token can be used to join
 * @param roomPrefix         the rooms of this app are the prefix and the ticket id
 */
@ConfigurationProperties("purpleume")
public record PurpleumeProperties(
    String apiSecret,
    @DefaultValue("https://api.purpleume.com") URI apiBase,
    String agentPasscode,
    String supervisorPasscode,
    @DefaultValue("15m") Duration agentAbsentLimit,
    @DefaultValue("10m") Duration tokenTtl,
    @DefaultValue("ticket-") String roomPrefix) {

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
