package com.example.supportdesk;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Collection;
import java.util.HexFormat;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

/**
 * The tickets, in memory: a stand-in for your helpdesk's database. A ticket
 * that needs a call gets the room "ticket-<id>" (the prefix is a setting);
 * the customer's link carries the ticket id and a MAC of it, so only this
 * server can make one.
 */
@Component
public class Tickets {
  public enum Status { OPEN, RESOLVED }

  public static final class Ticket {
    public final String id;
    public final String subject;
    public final String agentName;
    public final Instant createdAt;
    private final String room;
    public volatile Status status = Status.OPEN;
    public volatile String closedBecause;
    public volatile boolean videoStarted;

    Ticket(String id, String room, String subject, String agentName, Instant createdAt) {
      this.id = id;
      this.room = room;
      this.subject = subject;
      this.agentName = agentName;
      this.createdAt = createdAt;
    }

    public String room() {
      return room;
    }
  }

  private static final String ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
  private static final SecureRandom RANDOM = new SecureRandom();
  private final ConcurrentHashMap<String, Ticket> byId = new ConcurrentHashMap<>();
  private final PurpleumeProperties props;

  public Tickets(PurpleumeProperties props) {
    this.props = props;
  }

  public Ticket create(String subject, String agentName, Instant now) {
    var b = new StringBuilder();
    for (int i = 0; i < 8; i++) b.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
    var t = new Ticket(b.toString(), props.roomPrefix() + b, subject, agentName, now);
    byId.put(t.id, t);
    return t;
  }

  public Optional<Ticket> get(String id) {
    return Optional.ofNullable(id == null ? null : byId.get(id));
  }

  /** The ticket of a room name, for the scheduled job. */
  public Optional<Ticket> ofRoom(String room) {
    var prefix = props.roomPrefix();
    return room.startsWith(prefix) ? get(room.substring(prefix.length())) : Optional.empty();
  }

  public Collection<Ticket> all() {
    return byId.values();
  }

  /** The customer's key for a ticket: a MAC of its id with a key derived from the API key secret. */
  public String customerKey(Ticket t) {
    return t.id + "." + mac(t.id);
  }

  /** The ticket a customer key opens, or empty for a changed or made-up key. */
  public Optional<Ticket> fromCustomerKey(String key) {
    if (key == null) return Optional.empty();
    var dot = key.indexOf('.');
    if (dot < 0) return Optional.empty();
    var id = key.substring(0, dot);
    var given = key.substring(dot + 1).getBytes(StandardCharsets.US_ASCII);
    if (!MessageDigest.isEqual(given, mac(id).getBytes(StandardCharsets.US_ASCII))) return Optional.empty();
    return get(id);
  }

  private String mac(String id) {
    try {
      var m = Mac.getInstance("HmacSHA256");
      m.init(new SecretKeySpec(props.requireSecret().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
      return HexFormat.of().formatHex(m.doFinal(("rest-java customer link\n" + id).getBytes(StandardCharsets.UTF_8))).substring(0, 32);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }
}
