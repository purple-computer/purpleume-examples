package com.example.webhooks;

import java.time.Clock;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * At start, reads GET /v1/events from the newest event stored (or, with an
 * empty table, from PURPLEUME_CATCH_UP ago) and passes every event through
 * the same accept() as a delivery: events missed while the app was down are
 * applied, and those already stored are skipped by their id.
 */
@Component
public class CatchUp implements ApplicationRunner {
  private static final Logger log = LoggerFactory.getLogger(CatchUp.class);
  private static final JsonMapper JSON = new JsonMapper();
  private final PurpleumeProperties props;
  private final PurpleumeApi api;
  private final EventService events;
  private final Clock clock;

  public CatchUp(PurpleumeProperties props, PurpleumeApi api, EventService events, Clock clock) {
    this.props = props;
    this.api = api;
    this.events = events;
    this.clock = clock;
  }

  @Override
  public void run(ApplicationArguments args) {
    if (!props.hasApiSecret() || props.catchUp().isZero()) return;
    try {
      int[] counts = catchUp();
      log.info("caught up: {} events read, {} new", counts[0], counts[1]);
    } catch (RuntimeException e) {
      log.warn("could not catch up from GET /v1/events: {}", e.getMessage());
    }
  }

  /** Returns {read, new}. */
  public int[] catchUp() {
    Long newest = events.newestCreated();
    // A minute of overlap: an event created in the same second is not lost, and repeats are skipped.
    var since = newest != null ? Instant.ofEpochSecond(newest - 60) : clock.instant().minus(props.catchUp());
    int read = 0, fresh = 0;
    String cursor = null;
    for (int page = 0; page < 1000; page++) {
      JsonNode answer = api.events(since.toString(), cursor);
      for (JsonNode item : answer.get("data")) {
        read++;
        if (events.accept(JSON.treeToValue(item, Event.class))) fresh++;
      }
      var next = answer.get("nextCursor");
      if (next == null || next.isNull()) break;
      cursor = next.asString();
    }
    return new int[] {read, fresh};
  }
}
