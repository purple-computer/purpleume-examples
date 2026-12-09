package com.example.webhooks;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * The whole app on a random port, with a SQLite file of its own and a
 * stand-in for the REST API on localhost. Deliveries are signed here. No
 * request goes to purpleUMe.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class EndpointTest {
  static final String SECRET = "whsec_endpoint_test_secret";
  static final List<String> apiCalls = new CopyOnWriteArrayList<>();
  static volatile String eventsAnswer = "{\"data\":[],\"nextCursor\":null}";
  static HttpServer api;
  static Path db;

  @DynamicPropertySource
  static void props(DynamicPropertyRegistry r) throws Exception {
    api = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    api.createContext("/", ex -> {
      apiCalls.add(ex.getRequestMethod() + " " + ex.getRequestURI() + " " + ex.getRequestHeaders().getFirst("Authorization"));
      byte[] out = ex.getRequestURI().getPath().equals("/v1/events") ? eventsAnswer.getBytes(StandardCharsets.UTF_8) : new byte[0];
      if (out.length == 0) {
        ex.sendResponseHeaders(ex.getRequestURI().getPath().contains("gone") ? 404 : 204, -1);
      } else {
        ex.getResponseHeaders().add("content-type", "application/json");
        ex.sendResponseHeaders(200, out.length);
        ex.getResponseBody().write(out);
      }
      ex.close();
    });
    api.start();
    db = Files.createTempFile("webhook-java-test", ".db");
    r.add("spring.datasource.url", () -> "jdbc:sqlite:" + db);
    r.add("purpleume.webhook-secret", () -> SECRET);
    r.add("purpleume.api-secret", () -> "pum_sk_test");
    r.add("purpleume.api-base", () -> "http://127.0.0.1:" + api.getAddress().getPort());
    r.add("purpleume.catch-up", () -> "0s"); // CatchUp is called by the test below
  }

  @AfterAll
  static void stop() {
    api.stop(0);
  }

  @LocalServerPort int port;
  @Autowired JdbcClient jdbc;
  @Autowired CatchUp catchUp;
  final HttpClient http = HttpClient.newHttpClient();

  HttpResponse<String> deliver(String json, String signature) throws Exception {
    var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/webhooks/purpleume"))
        .header("content-type", "application/json")
        .POST(HttpRequest.BodyPublishers.ofString(json));
    if (signature != null) b.header("Purpleume-Signature", signature);
    return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
  }

  HttpResponse<String> deliver(String json) throws Exception {
    var body = json.getBytes(StandardCharsets.UTF_8);
    return deliver(json, WebhookSignatureTest.header(SECRET, Instant.now().getEpochSecond(), body));
  }

  static String event(String id, String type, String data) {
    return "{\"id\":\"" + id + "\",\"type\":\"" + type + "\",\"created\":" + Instant.now().getEpochSecond()
        + ",\"region\":\"global\",\"project\":\"prj_1\",\"apiVersion\":\"2026-11-15\",\"data\":" + data + "}";
  }

  static String id() {
    return "evt_" + UUID.randomUUID();
  }

  int count(String sql, Object... params) {
    return jdbc.sql(sql).params(params).query(Integer.class).single();
  }

  @Test
  void aSignedEventIsAppliedOnceEvenWhenDeliveredTwice() throws Exception {
    var id = id();
    var json = event(id, "room.started", "{\"room\":{\"name\":\"standup\",\"sid\":\"rm_twice\"}}");
    var first = deliver(json);
    var again = deliver(json);
    assertEquals(200, first.statusCode());
    assertEquals("accepted", first.body());
    assertEquals(200, again.statusCode());
    assertEquals("repeat", again.body());
    assertEquals(1, count("SELECT COUNT(*) FROM processed_events WHERE id = ?", id));
    assertEquals(1, count("SELECT COUNT(*) FROM room_sessions WHERE sid = 'rm_twice' AND name = 'standup'"));
  }

  @Test
  void aForgedOrUnsignedDeliveryIsRefusedAndNotRecorded() throws Exception {
    var id = id();
    var json = event(id, "room.started", "{\"room\":{\"name\":\"x\",\"sid\":\"rm_forged\"}}");
    var t = Instant.now().getEpochSecond();
    assertEquals(400, deliver(json, WebhookSignatureTest.header("whsec_wrong", t, json.getBytes(StandardCharsets.UTF_8))).statusCode());
    assertEquals(400, deliver(json, null).statusCode());
    assertEquals(400, deliver(json, WebhookSignatureTest.header(SECRET, t - 600, json.getBytes(StandardCharsets.UTF_8))).statusCode());
    assertEquals(0, count("SELECT COUNT(*) FROM processed_events WHERE id = ?", id));
  }

  @Test
  void anUnknownTypeIsAccepted() throws Exception {
    var res = deliver(event(id(), "something.new", "{\"x\":1}"));
    assertEquals(200, res.statusCode());
  }

  @Test
  void leftBeforeJoinedStillMakesOneAttendee() throws Exception {
    var room = "{\"name\":\"standup\",\"sid\":\"rm_order\"}";
    deliver(event(id(), "participant.left", "{\"room\":" + room + ",\"participant\":{\"sid\":\"pa_order\",\"identity\":\"ana\"},\"reason\":\"left\",\"durationSeconds\":30}"));
    deliver(event(id(), "participant.joined", "{\"room\":" + room + ",\"participant\":{\"sid\":\"pa_order\",\"identity\":\"ana\",\"name\":\"Ana\"}}"));
    assertEquals(1, count("SELECT COUNT(*) FROM attendees WHERE participant_sid = 'pa_order' AND name = 'Ana' AND reason = 'left' AND left_at IS NOT NULL"));
  }

  @Test
  void aFlaggedParticipantIsRemovedWithABanAfterTheAnswer() throws Exception {
    var res = deliver(event(id(), "moderation.flagged",
        "{\"incidentId\":\"inc_1\",\"room\":{\"name\":\"random-1\",\"sid\":\"rm_f\"},\"participant\":{\"sid\":\"pa_f\",\"identity\":\"v-bad\"},\"track\":{\"sid\":\"tr_1\",\"kind\":\"video\"},\"category\":\"sexual\",\"score\":0.97,\"action\":\"block\"}"));
    assertEquals(200, res.statusCode());
    var want = "DELETE /v1/rooms/random-1/participants/v-bad?ban=true Bearer pum_sk_test";
    for (int i = 0; i < 50 && !apiCalls.contains(want); i++) Thread.sleep(100);
    assertTrue(apiCalls.contains(want), apiCalls.toString());
  }

  @Test
  void catchingUpAppliesMissedEventsAndSkipsKnownOnes() throws Exception {
    var known = id();
    deliver(event(known, "webhook.test", "{}"));
    var missed = id();
    eventsAnswer = "{\"data\":[" + event(known, "webhook.test", "{}") + ","
        + event(missed, "room.finished", "{\"room\":{\"name\":\"standup\",\"sid\":\"rm_missed\"},\"usage\":{\"participantMinutes\":12}}")
        + "],\"nextCursor\":null}";
    int[] counts = catchUp.catchUp();
    assertEquals(2, counts[0]);
    assertEquals(1, counts[1]);
    assertEquals(1, count("SELECT COUNT(*) FROM room_sessions WHERE sid = 'rm_missed' AND participant_minutes = 12"));
    assertTrue(apiCalls.stream().anyMatch(c -> c.startsWith("GET /v1/events?since=") && c.endsWith("Bearer pum_sk_test")), apiCalls.toString());
  }

  @Test
  void healthzAnswers() throws Exception {
    var res = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/healthz")).build(), HttpResponse.BodyHandlers.ofString());
    assertEquals(200, res.statusCode());
  }
}
