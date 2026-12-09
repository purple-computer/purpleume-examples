package com.example.webhooks;

import java.time.Clock;
import java.time.Instant;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Records each event id once and applies the event to the tables, in one
 * transaction: a crash between the two cannot leave an event marked done but
 * not applied, and a repeat changes nothing.
 */
@Service
public class EventService {
  private final JdbcClient db;
  private final ApplicationEventPublisher publisher;
  private final Clock clock;

  /** Published for moderation.flagged; FlaggedListener acts on it after the commit. */
  public record Flagged(String room, String identity, String category, String action, String incidentId) {}

  public EventService(JdbcClient db, ApplicationEventPublisher publisher, Clock clock) {
    this.db = db;
    this.publisher = publisher;
    this.clock = clock;
  }

  /** True the first time this event id is seen, false for a repeat. */
  @Transactional
  public boolean accept(Event e) {
    int inserted = db.sql("INSERT INTO processed_events (id, type, created, received_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
        .params(e.id(), e.type(), e.created(), clock.instant().toString())
        .update();
    if (inserted == 0) return false;
    apply(e);
    return true;
  }

  private void apply(Event e) {
    var at = Instant.ofEpochSecond(e.created()).toString();
    switch (e.type()) {
      case "room.started" -> db.sql("INSERT INTO room_sessions (sid, name, started_at) VALUES (?, ?, ?) ON CONFLICT (sid) DO UPDATE SET started_at = excluded.started_at")
          .params(e.text("room", "sid"), e.text("room", "name"), at).update();
      // Deliveries are not ordered: room.finished may come first, so both upsert.
      case "room.finished" -> db.sql("""
              INSERT INTO room_sessions (sid, name, finished_at, participant_minutes) VALUES (?, ?, ?, ?)
              ON CONFLICT (sid) DO UPDATE SET finished_at = excluded.finished_at, participant_minutes = excluded.participant_minutes""")
          .params(e.text("room", "sid"), e.text("room", "name"), at, e.number("usage", "participantMinutes")).update();
      case "participant.joined" -> db.sql("""
              INSERT INTO attendees (participant_sid, room_sid, identity, name, joined_at) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (participant_sid) DO UPDATE SET joined_at = excluded.joined_at, name = excluded.name""")
          .params(e.text("participant", "sid"), e.text("room", "sid"), e.text("participant", "identity"), e.text("participant", "name"), at).update();
      case "participant.left" -> db.sql("""
              INSERT INTO attendees (participant_sid, room_sid, identity, left_at, reason) VALUES (?, ?, ?, ?, ?)
              ON CONFLICT (participant_sid) DO UPDATE SET left_at = excluded.left_at, reason = excluded.reason""")
          .params(e.text("participant", "sid"), e.text("room", "sid"), e.text("participant", "identity"), at, e.text("reason")).update();
      case "moderation.flagged" -> publisher.publishEvent(new Flagged(
          e.text("room", "name"), e.text("participant", "identity"), e.text("category"), e.text("action"), e.text("incidentId")));
      default -> {
        // webhook.test, track.*, moderation.paused and types added later:
        // recorded in processed_events, nothing else.
      }
    }
  }

  /** The newest event time stored, for catching up after a restart; null when the table is empty. */
  public Long newestCreated() {
    long newest = db.sql("SELECT COALESCE(MAX(created), 0) FROM processed_events").query(Long.class).single();
    return newest == 0 ? null : newest;
  }
}
