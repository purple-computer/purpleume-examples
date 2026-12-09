package com.example.webhooks;

import java.net.URI;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * The settings, from environment variables through application.properties.
 * Empty values do not stop the app (the health check answers either way).
 *
 * @param webhookSecret the endpoint's signing secret (whsec_...); without it every delivery is answered 500
 * @param apiSecret     optional API key secret (pum_sk_...): removes flagged participants and catches up at start
 * @param apiBase       the REST API
 * @param catchUp       how far back to read GET /v1/events at start when the table is empty; 0 turns catching up off
 */
@ConfigurationProperties("purpleume")
public record PurpleumeProperties(
    String webhookSecret,
    String apiSecret,
    @DefaultValue("https://api.purpleume.com") URI apiBase,
    @DefaultValue("24h") Duration catchUp) {

  public boolean hasApiSecret() {
    return apiSecret != null && !apiSecret.isBlank();
  }
}
