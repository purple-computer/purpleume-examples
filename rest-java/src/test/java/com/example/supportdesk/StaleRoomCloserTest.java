package com.example.supportdesk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

/** The scheduled job, one pass at a time, with a clock the test moves. */
class StaleRoomCloserTest {
  final StandInApi api;
  Instant now = Instant.parse("2026-12-09T10:00:00Z");
  final Clock clock = new Clock() {
    @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
    @Override public Clock withZone(java.time.ZoneId zone) { return this; }
    @Override public Instant instant() { return now; }
  };
  final PurpleumeProperties props;
  final Tickets tickets;
  final StaleRoomCloser closer;

  StaleRoomCloserTest() throws Exception {
    api = new StandInApi();
    props = new PurpleumeProperties(EndpointTest.SECRET, URI.create(api.base()), "a", "b", Duration.ofMinutes(15), Duration.ofMinutes(10), "ticket-");
    tickets = new Tickets(props);
    closer = new StaleRoomCloser(new PurpleumeRooms(props, RestClient.builder()), tickets, props, clock);
  }

  @AfterEach
  void stop() {
    api.server.stop(0);
  }

  @Test
  void aRoomWithoutAnAgentForFifteenMinutesIsClosedOnce() {
    var t = tickets.create("s", "Ana", now);
    var room = t.room();
    api.roomPages = List.of("{\"data\":[" + StandInApi.room(room) + "," + StandInApi.room("someone-elses-room") + "],\"nextCursor\":null}");
    api.participantPages.put(room, List.of("{\"data\":[" + StandInApi.participant("customer-" + t.id) + "],\"nextCursor\":null}"));

    assertEquals(0, closer.sweepOnce()); // first seen without an agent
    now = now.plus(Duration.ofMinutes(14));
    assertEquals(0, closer.sweepOnce());
    now = now.plus(Duration.ofMinutes(2));
    assertEquals(1, closer.sweepOnce());
    assertEquals(Tickets.Status.RESOLVED, t.status);
    assertTrue(api.calls.stream().anyMatch(c -> c.startsWith("DELETE /v1/rooms/" + room + " ")), api.calls.toString());
    // Another application's room is never touched.
    assertFalse(api.calls.stream().anyMatch(c -> c.contains("someone-elses-room/")), api.calls.toString());
  }

  @Test
  void anAgentComingBackResetsTheWait() {
    var t = tickets.create("s", "Ana", now);
    var room = t.room();
    api.roomPages = List.of("{\"data\":[" + StandInApi.room(room) + "],\"nextCursor\":null}");
    api.participantPages.put(room, List.of("{\"data\":[" + StandInApi.participant("customer-" + t.id) + "],\"nextCursor\":null}"));
    closer.sweepOnce();
    now = now.plus(Duration.ofMinutes(10));
    api.participantPages.put(room, List.of("{\"data\":[" + StandInApi.participant("agent-" + t.id) + "],\"nextCursor\":null}"));
    closer.sweepOnce();
    now = now.plus(Duration.ofMinutes(10));
    api.participantPages.put(room, List.of("{\"data\":[" + StandInApi.participant("customer-" + t.id) + "],\"nextCursor\":null}"));
    assertEquals(0, closer.sweepOnce()); // 10 minutes since the agent left
    assertEquals(Tickets.Status.OPEN, t.status);
  }

  @Test
  void everyPageOfRoomsIsRead() {
    var a = tickets.create("s", "Ana", now);
    var b = tickets.create("s", "Bo", now);
    api.roomPages = List.of(
        "{\"data\":[" + StandInApi.room(a.room()) + "],\"nextCursor\":\"p2\"}",
        "{\"data\":[" + StandInApi.room(b.room()) + "],\"nextCursor\":null}");
    api.participantPages.put(a.room(), List.of("{\"data\":[],\"nextCursor\":null}"));
    api.participantPages.put(b.room(), List.of("{\"data\":[],\"nextCursor\":null}"));
    closer.sweepOnce();
    now = now.plus(Duration.ofMinutes(16));
    assertEquals(2, closer.sweepOnce());
  }
}
