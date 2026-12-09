package com.example.tokenendpoint;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.example.tokenendpoint.RestTokenService.PurpleumeApiException;
import com.example.tokenendpoint.TokenService.TokenRequest;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.json.JsonMapper;

/** TOKEN_MODE=rest against a stand-in for POST /v1/tokens on localhost. */
class RestTokenServiceTest {
  private HttpServer server;
  private final AtomicReference<String> auth = new AtomicReference<>();
  private final AtomicReference<String> body = new AtomicReference<>();
  private volatile int status = 201;
  private volatile String answer = "{\"token\":\"t.o.k\",\"expiresAt\":\"2026-12-09T00:10:00Z\",\"region\":\"global\",\"rtcUrl\":\"wss://global.rtc.purpleume.com/rtc\"}";

  @BeforeEach
  void start() throws Exception {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/v1/tokens", ex -> {
      auth.set(ex.getRequestHeaders().getFirst("Authorization"));
      body.set(new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
      var bytes = answer.getBytes(StandardCharsets.UTF_8);
      ex.getResponseHeaders().add("content-type", "application/json");
      ex.sendResponseHeaders(status, bytes.length);
      ex.getResponseBody().write(bytes);
      ex.close();
    });
    server.start();
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  private RestTokenService service() {
    var props = new PurpleumeProperties(EndpointTest.SECRET, URI.create("http://127.0.0.1:" + server.getAddress().getPort()),
        "rest", Duration.ofMinutes(10), List.of("lobby"), "host passcode for tests", "");
    return new RestTokenService(props, RestClient.builder());
  }

  @Test
  void postsTheRequestWithTheSecretAsBearer() {
    var token = service().mint(new TokenRequest("lobby", "user-1", "Ana", 600, TokenController.grantsFor("VIEWER")));
    assertEquals("t.o.k", token);
    assertEquals("Bearer " + EndpointTest.SECRET, auth.get());
    var sent = new JsonMapper().readTree(body.get());
    assertEquals("lobby", sent.get("room").asString());
    assertEquals("user-1", sent.get("identity").asString());
    assertEquals("Ana", sent.get("name").asString());
    assertEquals(600, sent.get("ttl").asInt());
    assertEquals("{\"publish\":false,\"subscribe\":true,\"sources\":[],\"message\":false}", sent.get("grants").toString());
  }

  @Test
  void anErrorAnswerBecomesAnExceptionWithTheCode() {
    status = 401;
    answer = "{\"error\":{\"code\":\"unauthorized\",\"message\":\"bad key\",\"requestId\":\"req_1\"}}";
    var e = assertThrows(PurpleumeApiException.class,
        () -> service().mint(new TokenRequest("lobby", "user-1", "Ana", 600, TokenController.grantsFor("HOST"))));
    assertEquals(401, e.status);
    assertEquals("unauthorized", e.code);
    assertEquals("req_1", e.requestId);
  }
}
