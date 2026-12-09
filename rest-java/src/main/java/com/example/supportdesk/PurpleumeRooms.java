package com.example.supportdesk;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.json.JsonMapper;

/**
 * The purpleUMe REST API, as this app uses it: tokens, rooms and
 * participants. The API key secret goes in the Authorization header of every
 * call; error bodies become PurpleumeApiException with the API's code.
 */
@Service
public class PurpleumeRooms {
  private static final JsonMapper JSON = new JsonMapper();
  private final PurpleumeProperties props;
  private final RestClient http;

  @JsonInclude(JsonInclude.Include.NON_NULL)
  public record Grants(Boolean publish, Boolean subscribe, List<String> sources, Boolean message) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record Room(String name, String region, String sid, String createdAt, int participantCount) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record Track(String sid, String kind, String source, boolean muted) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  public record Participant(String sid, String identity, String name, String joinedAt, List<Track> tracks) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  record Page<T>(List<T> data, String nextCursor) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  record TokenAnswer(String token) {}

  @JsonIgnoreProperties(ignoreUnknown = true)
  record ErrorBody(Detail error) {
    @JsonIgnoreProperties(ignoreUnknown = true)
    record Detail(String code, String message, String requestId) {}
  }

  public PurpleumeRooms(PurpleumeProperties props, RestClient.Builder builder) {
    this.props = props;
    var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    factory.setReadTimeout(Duration.ofSeconds(15));
    this.http = builder
        .baseUrl(props.apiBase().toString())
        .requestFactory(factory)
        .requestInitializer(req -> req.getHeaders().setBearerAuth(props.requireSecret()))
        .defaultStatusHandler(HttpStatusCode::isError, (req, res) -> {
          ErrorBody body = null;
          try {
            body = JSON.readValue(res.getBody(), ErrorBody.class);
          } catch (RuntimeException ignored) {
            // not the API's error body
          }
          var d = body == null || body.error() == null ? new ErrorBody.Detail("http_" + res.getStatusCode().value(), "", "") : body.error();
          throw new PurpleumeApiException(res.getStatusCode().value(), d.code(), d.requestId());
        })
        .build();
  }

  // purpleume:excerpt start
  /** POST /v1/tokens: a token for one identity in one room, with these grants. */
  public String mintToken(String room, String identity, String name, Grants grants) {
    var body = new LinkedHashMap<String, Object>();
    body.put("room", room);
    body.put("identity", identity);
    body.put("name", name);
    body.put("ttl", props.tokenTtl().toSeconds());
    body.put("grants", grants);
    return http.post().uri("/v1/tokens").contentType(MediaType.APPLICATION_JSON).body(body)
        .retrieve().body(TokenAnswer.class).token();
  }

  /** DELETE /v1/rooms/{room}/participants/{identity}; with ban, the identity cannot rejoin until its token expires. */
  public void removeParticipant(String room, String identity, boolean ban) {
    http.delete().uri("/v1/rooms/{room}/participants/{identity}?ban={ban}", room, identity, ban).retrieve().toBodilessEntity();
  }

  /** DELETE /v1/rooms/{room}: everybody is disconnected (room_closed). */
  public void closeRoom(String room) {
    http.delete().uri("/v1/rooms/{room}", room).retrieve().toBodilessEntity();
  }
  // purpleume:excerpt end

  /** GET /v1/rooms/{room}/participants, every page. */
  public List<Participant> listParticipants(String room) {
    var all = new ArrayList<Participant>();
    String cursor = null;
    do {
      var c = cursor;
      Page<Participant> page = http.get()
          .uri(b -> b.path("/v1/rooms/{room}/participants").queryParamIfPresent("cursor", java.util.Optional.ofNullable(c)).build(room))
          .retrieve().body(new org.springframework.core.ParameterizedTypeReference<Page<Participant>>() {});
      all.addAll(page.data());
      cursor = page.nextCursor();
    } while (cursor != null);
    return all;
  }

  /** GET /v1/rooms, every page: the rooms that are open now. */
  public List<Room> listRooms() {
    var all = new ArrayList<Room>();
    String cursor = null;
    do {
      var c = cursor;
      Page<Room> page = http.get()
          .uri(b -> b.path("/v1/rooms").queryParam("limit", 100).queryParamIfPresent("cursor", java.util.Optional.ofNullable(c)).build())
          .retrieve().body(new org.springframework.core.ParameterizedTypeReference<Page<Room>>() {});
      all.addAll(page.data());
      cursor = page.nextCursor();
    } while (cursor != null);
    return all;
  }

  /** An error answer of the REST API. */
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

    public boolean notFound() {
      return status == 404;
    }
  }
}
