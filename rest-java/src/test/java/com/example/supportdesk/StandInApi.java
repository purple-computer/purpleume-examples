package com.example.supportdesk;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * A stand-in for the purpleUMe REST API on localhost: it records every call
 * and answers from what the test set. Tokens are "token-for-<identity>".
 */
final class StandInApi {
  final HttpServer server;
  final List<String> calls = new CopyOnWriteArrayList<>();
  final Map<String, String> bodies = new ConcurrentHashMap<>();
  /** GET /v1/rooms answer pages, in order; the last one repeats. */
  volatile List<String> roomPages = List.of("{\"data\":[],\"nextCursor\":null}");
  /** Participant pages per room; a room missing here answers 404. */
  final Map<String, List<String>> participantPages = new ConcurrentHashMap<>();
  /** DELETE answers this status when set (404 for "already gone"). */
  volatile int deleteStatus = 204;
  /** POST /v1/tokens answers this status when set to an error. */
  volatile int tokenStatus = 201;

  StandInApi() throws IOException {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", ex -> {
      var path = ex.getRequestURI().getPath();
      var query = ex.getRequestURI().getQuery();
      var body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      var call = ex.getRequestMethod() + " " + ex.getRequestURI() + " " + ex.getRequestHeaders().getFirst("Authorization");
      calls.add(call);
      int status = 200;
      String out = "";
      if (ex.getRequestMethod().equals("POST") && path.equals("/v1/tokens")) {
        var identity = body.replaceAll(".*\"identity\":\"([^\"]+)\".*", "$1");
        bodies.put("token:" + identity, body);
        status = tokenStatus;
        out = status == 201
            ? "{\"token\":\"token-for-" + identity + "\",\"expiresAt\":\"2026-12-09T00:00:00Z\",\"region\":\"global\",\"rtcUrl\":\"wss://global.rtc.purpleume.com/rtc\"}"
            : "{\"error\":{\"code\":\"unauthorized\",\"message\":\"bad key\",\"requestId\":\"req_test\"}}";
      } else if (ex.getRequestMethod().equals("GET") && path.equals("/v1/rooms")) {
        var pages = roomPages;
        out = pages.get(query != null && query.contains("cursor=p2") && pages.size() > 1 ? 1 : 0);
      } else if (ex.getRequestMethod().equals("GET") && path.endsWith("/participants")) {
        var room = path.split("/")[3];
        var pages = participantPages.get(room);
        if (pages == null) {
          status = 404;
          out = "{\"error\":{\"code\":\"not_found\",\"message\":\"no room\",\"requestId\":\"req_x\"}}";
        } else {
          out = pages.get(query != null && query.contains("cursor=p2") && pages.size() > 1 ? 1 : 0);
        }
      } else if (ex.getRequestMethod().equals("DELETE")) {
        status = deleteStatus;
        if (status == 404) out = "{\"error\":{\"code\":\"not_found\",\"message\":\"gone\",\"requestId\":\"req_y\"}}";
      }
      var bytes = out.getBytes(StandardCharsets.UTF_8);
      if (bytes.length > 0) ex.getResponseHeaders().add("content-type", "application/json");
      ex.sendResponseHeaders(status, bytes.length == 0 ? -1 : bytes.length);
      if (bytes.length > 0) ex.getResponseBody().write(bytes);
      ex.close();
    });
    server.start();
  }

  String base() {
    return "http://127.0.0.1:" + server.getAddress().getPort();
  }

  static String participant(String identity) {
    return "{\"sid\":\"pa_" + identity + "\",\"identity\":\"" + identity + "\",\"name\":\"N\",\"joinedAt\":\"2026-12-09T00:00:00Z\",\"tracks\":[]}";
  }

  static String room(String name) {
    return "{\"name\":\"" + name + "\",\"region\":\"global\",\"sid\":\"rm_" + name + "\",\"createdAt\":\"2026-12-09T00:00:00Z\",\"participantCount\":1,\"moderated\":false}";
  }
}
