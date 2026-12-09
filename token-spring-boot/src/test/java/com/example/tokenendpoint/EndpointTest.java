package com.example.tokenendpoint;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.CookieManager;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The whole app on a random port, signing locally with a made-up secret of
 * the right shape. No request goes to purpleUMe.
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      "purpleume.api-secret=" + EndpointTest.SECRET,
      "purpleume.host-passcode=host passcode for tests",
      "purpleume.viewer-passcode=viewer passcode for tests",
      "purpleume.rooms=lobby,standup",
    })
class EndpointTest {
  static final String SECRET = "pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
  // The public key of SECRET, from the SDKs' test vectors.
  static final String PUBLIC_KEY = "7zpXgx9iBs8TG9kJr-pEEUU1WrqWDdxWbwpvAneuG2M";
  private static final JsonMapper JSON = new JsonMapper();

  @LocalServerPort int port;

  /** A browser: its own cookies, and the X-XSRF-TOKEN header from the XSRF-TOKEN cookie. */
  class Browser {
    final CookieManager cookies = new CookieManager();
    final HttpClient http = HttpClient.newBuilder().cookieHandler(cookies).build();

    HttpResponse<String> get(String path) throws Exception {
      return http.send(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).build(), HttpResponse.BodyHandlers.ofString());
    }

    HttpResponse<String> post(String path, String json, boolean withXsrf) throws Exception {
      var b = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
          .header("content-type", "application/json")
          .POST(HttpRequest.BodyPublishers.ofString(json));
      if (withXsrf) {
        cookies.getCookieStore().getCookies().stream()
            .filter(c -> c.getName().equals("XSRF-TOKEN")).findFirst()
            .ifPresent(c -> b.header("X-XSRF-TOKEN", c.getValue()));
      }
      return http.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }

    HttpResponse<String> post(String path, String json) throws Exception {
      return post(path, json, true);
    }

    /** Opens the page (which sets the XSRF-TOKEN cookie) and signs in. */
    Browser signIn(String name, String passcode) throws Exception {
      assertEquals(200, get("/").statusCode());
      var res = post("/api/login", "{\"name\":\"" + name + "\",\"passcode\":\"" + passcode + "\"}");
      assertEquals(200, res.statusCode(), res.body());
      return this;
    }
  }

  static JsonNode claims(String token) {
    return JSON.readTree(new String(Base64.getUrlDecoder().decode(token.split("\\.")[1]), StandardCharsets.UTF_8));
  }

  @Test
  void aHostGetsATokenForTheRoomWithAnIdentityFromTheSession() throws Exception {
    var b = new Browser().signIn("Ana", "host passcode for tests");
    var first = JSON.readTree(b.post("/api/rooms/lobby/token", "{}").body());
    var token = first.get("token").asString();
    assertTrue(PurpleumeTokenTest.verifies(token, PUBLIC_KEY));
    var c = claims(token);
    assertEquals("lobby", c.get("room").asString());
    assertEquals("global", c.get("region").asString());
    assertEquals("Ana", c.get("name").asString());
    assertTrue(c.get("sub").asString().matches("user-[0-9a-f-]{36}"));
    assertEquals(600, c.get("exp").asLong() - c.get("iat").asLong());
    assertEquals("{\"publish\":true,\"subscribe\":true,\"sources\":[\"camera\",\"microphone\",\"screen\"],\"message\":false}", c.get("grants").toString());
    // getToken on a reconnect: the same identity.
    var again = claims(JSON.readTree(b.post("/api/rooms/lobby/token", "{}").body()).get("token").asString());
    assertEquals(c.get("sub").asString(), again.get("sub").asString());
    assertFalse(c.get("jti").asString().equals(again.get("jti").asString()));
  }

  @Test
  void aViewerMayNotPublish() throws Exception {
    var b = new Browser().signIn("Bo", "viewer passcode for tests");
    var c = claims(JSON.readTree(b.post("/api/rooms/standup/token", "{}").body()).get("token").asString());
    assertEquals("{\"publish\":false,\"subscribe\":true,\"sources\":[],\"message\":false}", c.get("grants").toString());
  }

  @Test
  void noSignInNoToken() throws Exception {
    var b = new Browser();
    b.get("/");
    assertEquals(401, b.post("/api/rooms/lobby/token", "{}").statusCode());
  }

  @Test
  void aWrongPasscodeOrNoNameIsRefused() throws Exception {
    var b = new Browser();
    b.get("/");
    assertEquals(403, b.post("/api/login", "{\"name\":\"Ana\",\"passcode\":\"wrong\"}").statusCode());
    assertEquals(400, b.post("/api/login", "{\"name\":\" \\u0000 \",\"passcode\":\"host passcode for tests\"}").statusCode());
    assertEquals(401, b.post("/api/rooms/lobby/token", "{}").statusCode());
  }

  @Test
  void aRoomOutsideTheListIsRefused() throws Exception {
    var b = new Browser().signIn("Ana", "host passcode for tests");
    assertEquals(403, b.post("/api/rooms/other/token", "{}").statusCode());
  }

  @Test
  void aPostWithoutTheXsrfHeaderIsRefused() throws Exception {
    // What another site's form could send with the session cookie.
    var b = new Browser().signIn("Ana", "host passcode for tests");
    assertEquals(403, b.post("/api/rooms/lobby/token", "{}", false).statusCode());
  }

  @Test
  void signingOutEndsTheSession() throws Exception {
    var b = new Browser().signIn("Ana", "host passcode for tests");
    assertEquals(204, b.post("/api/logout", "").statusCode());
    // Signing out also replaces the XSRF token: the page loads a new one.
    b.get("/");
    assertEquals(401, b.post("/api/rooms/lobby/token", "{}").statusCode());
  }

  @Test
  void healthzAnswers() throws Exception {
    var res = new Browser().get("/healthz");
    assertEquals(200, res.statusCode());
    assertEquals("ok", res.body());
  }
}
