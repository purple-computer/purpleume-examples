package com.example.webhooks;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * What to do when moderation flags a video: here, remove the participant from
 * the room with a ban. It runs after the commit, on another thread, so the
 * delivery is answered without waiting for the REST call. Change it to suit
 * your service (tell a host, only for the block action, ...).
 */
@Component
public class FlaggedListener {
  private static final Logger log = LoggerFactory.getLogger(FlaggedListener.class);
  private final PurpleumeProperties props;
  private final PurpleumeApi api;

  public FlaggedListener(PurpleumeProperties props, PurpleumeApi api) {
    this.props = props;
    this.api = api;
  }

  @Async
  @TransactionalEventListener
  public void onFlagged(EventService.Flagged f) {
    log.info("flagged: room={} identity={} category={} action={} incident={}", f.room(), f.identity(), f.category(), f.action(), f.incidentId());
    if (f.room() == null || f.identity() == null) return;
    if (!props.hasApiSecret()) {
      log.warn("Set PURPLEUME_API_SECRET to remove flagged participants");
      return;
    }
    try {
      boolean removed = api.removeWithBan(f.room(), f.identity());
      log.info(removed ? "removed {} from {} with a ban" : "{} had already left {}", f.identity(), f.room());
    } catch (RuntimeException e) {
      // The delivery was answered already and is not retried: log it, and
      // retry from your own queue if the removal must happen.
      log.error("could not remove {} from {}: {}", f.identity(), f.room(), e.getMessage());
    }
  }
}
