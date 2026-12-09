package com.example.supportdesk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The whole app on a random port against a stand-in REST API. No request goes to purpleUMe. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class EndpointTest {
  static final String SECRET = "pum_sk_01JZ0000000000000000000000_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  static final String AGENT = "agent passcode for tests";
  static final String SUPERVISOR = "supervisor passcode for tests";
  static final JsonMapper JSON = new JsonMapper();
  static StandInApi api;

  @DynamicPropertySource
  static void props(DynamicPropertyRegistry r) throws Exception {
    api = new StandInApi();
    r.add("purpleume.api-base", api::base);
    r.add("purpleume.api-secret", () -> SECRET);
    r.add("purpleume.agent-passcode", () -> AGENT);
    r.add("purpleume.supervisor-passcode", () -> SUPERVISOR);
    r.add("purpleume.sweep-every", () -> "1h"); // the test calls the closer itself
  }

  @AfterAll
  static void stop() {
    api.server.stop(0);
  }

  @BeforeEach
  void reset() {
    api.calls.clear();
    api.deleteStatus = 204;
    api.tokenStatus = 201;
  }

  @LocalServerPort int port;
  @org.springframework.beans.factory.annotation.Autowired Tickets tickets;
  final HttpClient http = HttpClient.newHttpClient();

  HttpResponse<String> post(String path, String json) throws Exception {
    return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
        .header("content-type", "application/json").POST(HttpRequest.BodyPublishers.ofString(json)).build(), HttpResponse.BodyHandlers.ofString());
  }

  JsonNode json(HttpResponse<String> res) {
    return JSON.readTree(res.body());
  }

  String newTicket() throws Exception {
    var res = post("/api/tickets", "{\"passcode\":\"" + AGENT + "\",\"subject\":\"Printer\",\"agentName\":\"Ana\"}");
    assertEquals(200, res.statusCode(), res.body());
    return json(res).get("id").asString();
  }

  @Test
  void startVideoMintsTheAgentsTokenForTheTicketRoom() throws Exception {
    var id = newTicket();
    var res = post("/api/tickets/" + id + "/video", "{\"passcode\":\"" + AGENT + "\"}");
    assertEquals(200, res.statusCode());
    var j = json(res);
    assertEquals("token-for-agent-" + id, j.get("token").asString());
    assertEquals("ticket-" + id, j.get("room").asString());
    assertTrue(j.get("customerPath").asString().startsWith("/#c=" + id + "."));
    var sent = JSON.readTree(api.bodies.get("token:agent-" + id));
    assertEquals("ticket-" + id, sent.get("room").asString());
    assertEquals("Ana", sent.get("name").asString());
    assertEquals(600, sent.get("ttl").asInt());
    assertEquals("{\"publish\":true,\"subscribe\":true,\"sources\":[\"camera\",\"microphone\",\"screen\"],\"message\":false}", sent.get("grants").toString());
    assertTrue(api.calls.contains("POST /v1/tokens Bearer " + SECRET), api.calls.toString());
  }

  @Test
  void theCustomerLinkGivesCameraAndMicrophoneOnlyAndOnlyForItsTicket() throws Exception {
    var id = newTicket();
    // Before the agent starts the video: not yet.
    var early = post("/api/tickets/" + id + "/customer-token", "{\"key\":\"x\"}");
    assertEquals(403, early.statusCode());
    var key = json(post("/api/tickets/" + id + "/video", "{\"passcode\":\"" + AGENT + "\"}")).get("customerPath").asString().substring(4);
    var res = post("/api/tickets/" + id + "/customer-token", "{\"key\":\"" + key + "\"}");
    assertEquals(200, res.statusCode(), res.body());
    assertEquals("token-for-customer-" + id, json(res).get("token").asString());
    var sent = JSON.readTree(api.bodies.get("token:customer-" + id));
    assertEquals("{\"publish\":true,\"subscribe\":true,\"sources\":[\"camera\",\"microphone\"],\"message\":false}", sent.get("grants").toString());
    // A changed key, or the key of this ticket used for another: refused.
    assertEquals(403, post("/api/tickets/" + id + "/customer-token", "{\"key\":\"" + key.substring(0, key.length() - 1) + (key.endsWith("0") ? "1" : "0") + "\"}").statusCode());
    var other = newTicket();
    assertEquals(403, post("/api/tickets/" + other + "/customer-token", "{\"key\":\"" + key + "\"}").statusCode());
  }

  @Test
  void aCustomerLinkBeforeStartVideoWaits() throws Exception {
    var id = newTicket();
    var key = tickets.customerKey(tickets.get(id).orElseThrow());
    var res = post("/api/tickets/" + id + "/customer-token", "{\"key\":\"" + key + "\"}");
    assertEquals(409, res.statusCode());
    assertTrue(api.calls.isEmpty(), api.calls.toString());
  }

  @Test
  void wrongPasscodesAreRefused() throws Exception {
    var id = newTicket();
    assertEquals(403, post("/api/tickets", "{\"passcode\":\"nope\"}").statusCode());
    assertEquals(403, post("/api/tickets/" + id + "/video", "{\"passcode\":\"nope\"}").statusCode());
    // The agent passcode is not a supervisor passcode.
    assertEquals(403, post("/api/tickets/" + id + "/participants", "{\"passcode\":\"" + AGENT + "\"}").statusCode());
    assertEquals(403, post("/api/tickets/" + id + "/participants/x/remove", "{\"passcode\":\"" + AGENT + "\",\"ban\":true}").statusCode());
    assertTrue(api.calls.isEmpty(), api.calls.toString());
  }

  @Test
  void theSupervisorListsEveryPageAndRemovesWithOrWithoutABan() throws Exception {
    var id = newTicket();
    api.participantPages.put("ticket-" + id, List.of(
        "{\"data\":[" + StandInApi.participant("agent-" + id) + "],\"nextCursor\":\"p2\"}",
        "{\"data\":[" + StandInApi.participant("customer-" + id) + "],\"nextCursor\":null}"));
    var list = post("/api/tickets/" + id + "/participants", "{\"passcode\":\"" + SUPERVISOR + "\"}");
    assertEquals(200, list.statusCode());
    assertEquals(2, json(list).size());
    assertEquals(204, post("/api/tickets/" + id + "/participants/customer-" + id + "/remove", "{\"passcode\":\"" + SUPERVISOR + "\",\"ban\":true}").statusCode());
    assertEquals(204, post("/api/tickets/" + id + "/participants/customer-" + id + "/remove", "{\"passcode\":\"" + SUPERVISOR + "\",\"ban\":false}").statusCode());
    assertTrue(api.calls.contains("DELETE /v1/rooms/ticket-" + id + "/participants/customer-" + id + "?ban=true Bearer " + SECRET), api.calls.toString());
    assertTrue(api.calls.contains("DELETE /v1/rooms/ticket-" + id + "/participants/customer-" + id + "?ban=false Bearer " + SECRET), api.calls.toString());
  }

  @Test
  void aRoomNobodyIsInListsNobody() throws Exception {
    var id = newTicket();
    var res = post("/api/tickets/" + id + "/participants", "{\"passcode\":\"" + SUPERVISOR + "\"}");
    assertEquals(200, res.statusCode());
    assertEquals(0, json(res).size());
  }

  @Test
  void resolvingClosesTheRoomAndEndsTheLink() throws Exception {
    var id = newTicket();
    var key = json(post("/api/tickets/" + id + "/video", "{\"passcode\":\"" + AGENT + "\"}")).get("customerPath").asString().substring(4);
    api.deleteStatus = 404; // nobody was in the room: still resolved
    var res = post("/api/tickets/" + id + "/resolve", "{\"passcode\":\"" + AGENT + "\"}");
    assertEquals(200, res.statusCode());
    assertEquals("resolved", json(res).get("status").asString());
    assertTrue(api.calls.contains("DELETE /v1/rooms/ticket-" + id + " Bearer " + SECRET), api.calls.toString());
    assertEquals(410, post("/api/tickets/" + id + "/customer-token", "{\"key\":\"" + key + "\"}").statusCode());
    assertEquals(410, post("/api/tickets/" + id + "/video", "{\"passcode\":\"" + AGENT + "\"}").statusCode());
  }

  @Test
  void anApiErrorIsA502WithItsCode() throws Exception {
    var id = newTicket();
    api.tokenStatus = 401;
    var res = post("/api/tickets/" + id + "/video", "{\"passcode\":\"" + AGENT + "\"}");
    assertEquals(502, res.statusCode());
    assertEquals("purpleUMe answered unauthorized", json(res).get("error").asString());
  }

  @Test
  void healthzAnswers() throws Exception {
    var res = http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/healthz")).build(), HttpResponse.BodyHandlers.ofString());
    assertEquals(200, res.statusCode());
  }
}
