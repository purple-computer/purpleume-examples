package com.example.webhooks;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import tools.jackson.databind.JsonNode;

/**
 * An event, as delivered to the endpoint and listed by GET /v1/events. data
 * stays a tree: its shape depends on type, and new types can appear at any
 * time.
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Event(String id, String type, long created, String region, String project, String apiVersion, JsonNode data) {

  /** A text member at a path in data, or null. */
  public String text(String... path) {
    JsonNode n = data;
    for (var p : path) {
      if (n == null) return null;
      n = n.get(p);
    }
    return n == null || n.isNull() ? null : n.asString();
  }

  public Long number(String... path) {
    JsonNode n = data;
    for (var p : path) {
      if (n == null) return null;
      n = n.get(p);
    }
    return n == null || !n.isNumber() ? null : n.asLong();
  }
}
