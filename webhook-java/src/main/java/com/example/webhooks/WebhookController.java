package com.example.webhooks;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

/**
 * POST /webhooks/purpleume: one delivery. The body arrives as bytes, so
 * nothing parses it before the signature is checked; then the event is
 * recorded and applied in one transaction, and the answer goes back at once.
 */
@RestController
public class WebhookController {
  private static final Logger log = LoggerFactory.getLogger(WebhookController.class);
  private static final JsonMapper JSON = new JsonMapper();
  private final PurpleumeProperties props;
  private final EventService events;
  private final Clock clock;

  public WebhookController(PurpleumeProperties props, EventService events, Clock clock) {
    this.props = props;
    this.events = events;
    this.clock = clock;
  }

  // purpleume:excerpt start
  @PostMapping("/webhooks/purpleume")
  public ResponseEntity<String> receive(
      @RequestBody(required = false) byte[] body,
      @RequestHeader(name = "Purpleume-Signature", required = false) String signature) {
    var secret = props.webhookSecret();
    if (secret == null || secret.isBlank()) {
      log.error("Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see .env.example)");
      return ResponseEntity.status(500).build();
    }
    var raw = body == null ? new byte[0] : body;
    // The signature covers these exact bytes: check it before any JSON parser.
    var result = WebhookSignature.verify(raw, signature, secret.trim(), clock.instant());
    if (result != WebhookSignature.Result.OK) {
      log.warn("Rejected a delivery: {}", result); // not the body: it is not trusted
      return ResponseEntity.badRequest().build();
    }
    Event event;
    try {
      event = JSON.readValue(raw, Event.class);
    } catch (JacksonException e) {
      return ResponseEntity.badRequest().build();
    }
    // One transaction: the event id goes in once, with the work it causes. A
    // repeat (a retry, a resend) is answered 200 so that the retries stop.
    boolean first = events.accept(event);
    log.info("{} {} {}", first ? "accepted" : "repeat", event.id(), event.type());
    return ResponseEntity.ok(first ? "accepted" : "repeat");
  }
  // purpleume:excerpt end

  /** GET /healthz for the platform's health check. It reads no setting. */
  @GetMapping("/healthz")
  public String healthz() {
    return "ok";
  }
}
