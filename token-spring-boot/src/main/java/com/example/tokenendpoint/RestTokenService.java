package com.example.tokenendpoint;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

/**
 * Asks the REST API for the token: POST /v1/tokens with the API key secret as
 * Bearer. One round trip per token; purpleUMe checks the account and the
 * region as it mints. TOKEN_MODE=rest.
 */
@Service
@ConditionalOnProperty(name = "purpleume.token-mode", havingValue = "rest")
public class RestTokenService implements TokenService {
  private final PurpleumeProperties props;
  private final RestClient http;

  /** The error body of the API: {"error": {"code", "message", "requestId"}}. */
  record ApiError(Detail error) {
    record Detail(String code, String message, String requestId) {}
  }

  record Answer(String token) {}

  public RestTokenService(PurpleumeProperties props, RestClient.Builder builder) {
    this.props = props;
    var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    factory.setReadTimeout(Duration.ofSeconds(10));
    this.http = builder.baseUrl(props.apiBase().toString()).requestFactory(factory).build();
  }

  @Override
  public String mint(TokenRequest r) {
    var body = new java.util.LinkedHashMap<String, Object>();
    body.put("room", r.room());
    body.put("identity", r.identity());
    if (r.name() != null) body.put("name", r.name());
    body.put("ttl", r.ttlSeconds());
    body.put("grants", r.grants());
    Answer answer = http.post()
        .uri("/v1/tokens")
        .header("Authorization", "Bearer " + props.requireSecret())
        .contentType(MediaType.APPLICATION_JSON)
        .body(body)
        .retrieve()
        .onStatus(HttpStatusCode::isError, (req, res) -> {
          ApiError err = null;
          try {
            err = new tools.jackson.databind.json.JsonMapper().readValue(res.getBody(), ApiError.class);
          } catch (RuntimeException ignored) {
            // not the API's error body (a proxy, a timeout page)
          }
          var d = err == null || err.error() == null ? new ApiError.Detail("http_" + res.getStatusCode().value(), "", "") : err.error();
          throw new PurpleumeApiException(res.getStatusCode().value(), d.code(), d.requestId());
        })
        .body(Answer.class);
    if (answer == null || answer.token() == null) throw new PurpleumeApiException(502, "no_token", "");
    return answer.token();
  }

  /** An error answer of the REST API, with its code and request id. */
  public static final class PurpleumeApiException extends RuntimeException {
    public final int status;
    public final String code;
    public final String requestId;

    public PurpleumeApiException(int status, String code, String requestId) {
      super("purpleUMe answered " + status + " " + code + (requestId == null || requestId.isEmpty() ? "" : " (" + requestId + ")"));
      this.status = status;
      this.code = code;
      this.requestId = requestId;
    }
  }
}
