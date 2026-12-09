// What the queue consumer does with each event. Every write is keyed on the
// event, so running a message twice (a queue retry) leaves the same rows.
import type { WebhookEvent } from './verify';

export async function handleEvent(db: D1Database, event: WebhookEvent): Promise<void> {
  const d = event.data;
  switch (event.type) {
    case 'moderation.flagged':
      // For staff to review: which room, who, which track and why.
      await db
        .prepare(
          `INSERT OR IGNORE INTO moderation_flags (event_id, incident_id, room, identity, track, category, score, action, created)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          event.id,
          d.incidentId ?? null,
          d.room?.name ?? '',
          d.participant?.identity ?? '',
          d.track?.sid ?? null,
          d.category ?? '',
          typeof d.score === 'number' ? d.score : null,
          d.action ?? null,
          event.created,
        )
        .run();
      break;
    case 'moderation.unavailable':
    case 'moderation.recovered': {
      // Deliveries are not ordered: an older event never overwrites a newer one.
      const available = event.type === 'moderation.recovered' ? 1 : 0;
      await db
        .prepare(
          `INSERT INTO moderation_status (region, available, fail_mode, since) VALUES (?, ?, ?, ?)
           ON CONFLICT (region) DO UPDATE SET available = excluded.available, fail_mode = excluded.fail_mode, since = excluded.since
           WHERE excluded.since >= moderation_status.since`,
        )
        .bind(event.region ?? 'global', available, d.failMode ?? null, event.created)
        .run();
      break;
    }
    case 'usage.free_tier_threshold':
      // Send yourself an email here, through your mail provider's HTTP API.
      console.warn(JSON.stringify({ event: event.type, meter: d.meter, percent: d.percent, usedUsd: d.usedUsd, allowanceUsd: d.allowanceUsd }));
      break;
    default:
      // Every other type, and the types added later, are accepted and ignored.
      console.log(JSON.stringify({ event: event.type, id: event.id }));
  }
}
