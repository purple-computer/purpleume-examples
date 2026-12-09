package com.example.supportdesk;

import com.example.supportdesk.PurpleumeRooms.Grants;
import com.example.supportdesk.PurpleumeRooms.PurpleumeApiException;
import com.example.supportdesk.Tickets.Status;
import com.example.supportdesk.Tickets.Ticket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.util.List;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * The support desk's endpoints. Agents and supervisors type a passcode, a
 * stand-in for your helpdesk's sign-in; customers come with the link of
 * their ticket.
 */
@RestController
public class TicketController {
  // Agents share the screen to show a setting; customers send camera and microphone only.
  static final Grants AGENT = new Grants(true, true, List.of("camera", "microphone", "screen"), false);
  static final Grants CUSTOMER = new Grants(true, true, List.of("camera", "microphone"), false);

  private final PurpleumeRooms api;
  private final Tickets tickets;
  private final PurpleumeProperties props;
  private final Clock clock;

  public TicketController(PurpleumeRooms api, Tickets tickets, PurpleumeProperties props, Clock clock) {
    this.api = api;
    this.tickets = tickets;
    this.props = props;
    this.clock = clock;
  }

  record NewTicket(String passcode, String subject, String agentName) {}

  record Passcode(String passcode) {}

  record CustomerJoin(String key) {}

  record Removal(String passcode, boolean ban) {}

  record Error(String error) {}

  record Join(String token, String room, String identity, String customerPath) {}

  record TicketView(String id, String subject, String status, String closedBecause, String room) {}

  /** POST /api/tickets: an agent opens a ticket (in your helpdesk, it already exists). */
  @PostMapping("/api/tickets")
  public ResponseEntity<?> create(@RequestBody NewTicket body) {
    if (!passcode("AGENT_PASSCODE", props.agentPasscode(), body.passcode())) return deny();
    var t = tickets.create(clean(body.subject(), 80, "Support call"), clean(body.agentName(), 40, "Agent"), clock.instant());
    return ResponseEntity.ok(view(t));
  }

  /**
   * POST /api/tickets/{id}/video: Start video. The room is named after the
   * ticket; nothing is created at purpleUMe: the room starts when the agent
   * joins with this token. The answer has the customer's link.
   */
  @PostMapping("/api/tickets/{id}/video")
  public ResponseEntity<?> startVideo(@PathVariable String id, @RequestBody Passcode body) {
    if (!passcode("AGENT_PASSCODE", props.agentPasscode(), body.passcode())) return deny();
    var t = tickets.get(id).orElse(null);
    if (t == null) return notFound();
    if (t.status != Status.OPEN) return closed(t);
    t.videoStarted = true;
    var token = api.mintToken(t.room(), "agent-" + t.id, t.agentName, AGENT);
    return noStore(new Join(token, t.room(), "agent-" + t.id, "/#c=" + tickets.customerKey(t)));
  }

  /** POST /api/tickets/{id}/customer-token: the customer's link proves the ticket; one room, camera and microphone. */
  @PostMapping("/api/tickets/{id}/customer-token")
  public ResponseEntity<?> customerToken(@PathVariable String id, @RequestBody CustomerJoin body) {
    var t = tickets.fromCustomerKey(body.key()).orElse(null);
    if (t == null || !t.id.equals(id)) return ResponseEntity.status(403).body(new Error("this link is not a ticket of this desk"));
    if (t.status != Status.OPEN) return closed(t);
    if (!t.videoStarted) return ResponseEntity.status(409).body(new Error("the agent has not started the video yet"));
    var token = api.mintToken(t.room(), "customer-" + t.id, "Customer", CUSTOMER);
    return noStore(new Join(token, t.room(), "customer-" + t.id, null));
  }

  /** POST /api/tickets/{id}/participants: who is in the ticket's call, for supervisors. */
  @PostMapping("/api/tickets/{id}/participants")
  public ResponseEntity<?> participants(@PathVariable String id, @RequestBody Passcode body) {
    if (!passcode("SUPERVISOR_PASSCODE", props.supervisorPasscode(), body.passcode())) return deny();
    var t = tickets.get(id).orElse(null);
    if (t == null) return notFound();
    try {
      return noStore(api.listParticipants(t.room()));
    } catch (PurpleumeApiException e) {
      if (e.notFound()) return noStore(List.of()); // nobody in the room: it is not open
      throw e;
    }
  }

  /** POST /api/tickets/{id}/participants/{identity}/remove: Remove, or Remove and ban. */
  @PostMapping("/api/tickets/{id}/participants/{identity}/remove")
  public ResponseEntity<?> remove(@PathVariable String id, @PathVariable String identity, @RequestBody Removal body) {
    if (!passcode("SUPERVISOR_PASSCODE", props.supervisorPasscode(), body.passcode())) return deny();
    var t = tickets.get(id).orElse(null);
    if (t == null) return notFound();
    try {
      api.removeParticipant(t.room(), identity, body.ban());
    } catch (PurpleumeApiException e) {
      if (!e.notFound()) throw e; // 404: they had left already
    }
    return ResponseEntity.noContent().build();
  }

  /** POST /api/tickets/{id}/resolve: the agent resolves the ticket, and the call ends for everyone. */
  @PostMapping("/api/tickets/{id}/resolve")
  public ResponseEntity<?> resolve(@PathVariable String id, @RequestBody Passcode body) {
    if (!passcode("AGENT_PASSCODE", props.agentPasscode(), body.passcode())) return deny();
    var t = tickets.get(id).orElse(null);
    if (t == null) return notFound();
    try {
      api.closeRoom(t.room());
    } catch (PurpleumeApiException e) {
      if (!e.notFound()) throw e; // 404: nobody was in the room
    }
    t.status = Status.RESOLVED;
    t.closedBecause = "resolved by the agent";
    return ResponseEntity.ok(view(t));
  }

  /** GET /api/tickets/{id}: the ticket's state, for the customer's page. */
  @GetMapping("/api/tickets/{id}")
  public ResponseEntity<?> get(@PathVariable String id) {
    return tickets.get(id).<ResponseEntity<?>>map(t -> noStore(view(t))).orElseGet(TicketController::notFound);
  }

  /** GET /healthz for the platform's health check. It reads no setting. */
  @GetMapping("/healthz")
  public String healthz() {
    return "ok";
  }

  private static TicketView view(Ticket t) {
    return new TicketView(t.id, t.subject, t.status.name().toLowerCase(), t.closedBecause, t.room());
  }

  /** Compares a passcode with the configured one in constant time; a short or missing one is a setting error. */
  static boolean passcode(String name, String expected, String given) {
    if (expected == null || expected.length() < 12) throw new PurpleumeProperties.ConfigException("Set " + name + " (12 characters or more) on the server");
    if (given == null) return false;
    return MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), expected.getBytes(StandardCharsets.UTF_8));
  }

  static String clean(String value, int max, String fallback) {
    var s = value == null ? "" : value.replaceAll("[\\p{Cc}\\p{Cf}]", "").trim();
    if (s.isEmpty()) return fallback;
    return s.codePointCount(0, s.length()) > max ? s.substring(0, s.offsetByCodePoints(0, max)) : s;
  }

  private static ResponseEntity<?> noStore(Object body) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(body);
  }

  private static ResponseEntity<?> deny() {
    return ResponseEntity.status(403).body(new Error("wrong passcode"));
  }

  private static ResponseEntity<?> notFound() {
    return ResponseEntity.status(404).body(new Error("no such ticket"));
  }

  private static ResponseEntity<?> closed(Ticket t) {
    return ResponseEntity.status(410).body(new Error("the ticket is closed: " + t.closedBecause));
  }
}
