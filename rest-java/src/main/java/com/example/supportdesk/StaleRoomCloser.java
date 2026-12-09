package com.example.supportdesk;

import com.example.supportdesk.PurpleumeRooms.PurpleumeApiException;
import java.time.Clock;
import java.time.Instant;
import java.util.HashSet;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Once a minute: lists the open rooms, and for each ticket room asks who is
 * in it. A room where no agent has been present for AGENT_ABSENT_LIMIT
 * (15 minutes) is closed, and its ticket resolved: the agent walked away and
 * the customer is waiting alone.
 */
@Component
public class StaleRoomCloser {
  private static final Logger log = LoggerFactory.getLogger(StaleRoomCloser.class);
  private final PurpleumeRooms api;
  private final Tickets tickets;
  private final PurpleumeProperties props;
  private final Clock clock;
  /** When an agent was last seen in each open ticket room (or when the room was first seen without one). */
  private final Map<String, Instant> agentSeen = new ConcurrentHashMap<>();

  public StaleRoomCloser(PurpleumeRooms api, Tickets tickets, PurpleumeProperties props, Clock clock) {
    this.api = api;
    this.tickets = tickets;
    this.props = props;
    this.clock = clock;
  }

  @Scheduled(fixedDelayString = "${purpleume.sweep-every:60s}", initialDelayString = "${purpleume.sweep-every:60s}")
  public void sweep() {
    if (props.apiSecret() == null || props.apiSecret().isBlank()) return;
    try {
      sweepOnce();
    } catch (RuntimeException e) {
      log.warn("sweep failed, trying again next time: {}", e.getMessage());
    }
  }

  /** One pass; returns how many rooms it closed. */
  public int sweepOnce() {
    var now = clock.instant();
    var open = new HashSet<String>();
    int closed = 0;
    for (var room : api.listRooms()) {
      // Only the rooms of this app's tickets: the project may have others.
      var ticket = tickets.ofRoom(room.name());
      if (ticket.isEmpty()) continue;
      open.add(room.name());
      boolean agentHere;
      try {
        agentHere = api.listParticipants(room.name()).stream().anyMatch(p -> p.identity().startsWith("agent-"));
      } catch (PurpleumeApiException e) {
        if (e.notFound()) continue; // it ended since the list
        throw e;
      }
      if (agentHere) {
        agentSeen.put(room.name(), now);
        continue;
      }
      var since = agentSeen.computeIfAbsent(room.name(), r -> now);
      if (since.plus(props.agentAbsentLimit()).isAfter(now)) continue;
      try {
        api.closeRoom(room.name());
      } catch (PurpleumeApiException e) {
        if (!e.notFound()) throw e; // 404: it emptied in the meantime
      }
      ticket.get().status = Tickets.Status.RESOLVED;
      ticket.get().closedBecause = "no agent for " + props.agentAbsentLimit().toMinutes() + " minutes";
      agentSeen.remove(room.name());
      log.info("closed {}: no agent since {}", room.name(), since);
      closed++;
    }
    // Rooms that ended by themselves: forget them.
    agentSeen.keySet().retainAll(open);
    return closed;
  }
}
