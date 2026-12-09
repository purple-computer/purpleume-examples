package com.example.webhooks;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.JsonNode;

/** The two REST calls of this app, with the API key secret as Bearer. */
@Component
public class PurpleumeApi {
  private final PurpleumeProperties props;
  private final RestClient http;

  public PurpleumeApi(PurpleumeProperties props, RestClient.Builder builder) {
    this.props = props;
    var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    factory.setReadTimeout(Duration.ofSeconds(15));
    this.http = builder.baseUrl(props.apiBase().toString())
        .requestFactory(factory)
        .defaultHeaders(h -> {
          if (props.hasApiSecret()) h.setBearerAuth(props.apiSecret().trim());
        })
        .build();
  }

  /**
   * DELETE /v1/rooms/{room}/participants/{identity}?ban=true. False when the
   * participant had already left (404).
   */
  public boolean removeWithBan(String room, String identity) {
    try {
      http.delete().uri("/v1/rooms/{room}/participants/{identity}?ban=true", room, identity).retrieve().toBodilessEntity();
      return true;
    } catch (HttpClientErrorException.NotFound e) {
      return false;
    }
  }

  /** One page of GET /v1/events, oldest first. */
  public JsonNode events(String since, String cursor) {
    return http.get()
        .uri(b -> {
          b.path("/v1/events").queryParam("since", since).queryParam("limit", 100);
          if (cursor != null) b.queryParam("cursor", cursor);
          return b.build();
        })
        .retrieve()
        .body(JsonNode.class);
  }
}
