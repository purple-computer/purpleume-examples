// The two ways an event comes in, the webhook and the catch-up, end in the
// same step: record the id in D1, then queue the event.
import type { Env } from './index';
import type { WebhookEvent } from './verify';

const API_BASE = 'https://api.purpleume.com';
// Deliveries are retried for about a day and are not ordered, so the catch-up
// reads from a day before the newest event it has seen. Events are kept 30 days.
const CATCH_UP_MARGIN_SECONDS = 24 * 3600;
const EVENTS_KEPT_SECONDS = 30 * 24 * 3600 - 3600;

/**
 * Records the id, then queues the event. False for an id seen before. If the
 * queue refuses, the id is forgotten again so the retry is not skipped.
 */
export async function recordAndQueue(env: Env, event: WebhookEvent, source: 'webhook' | 'catch-up'): Promise<boolean> {
  const inserted = await env.DB.prepare(
    'INSERT OR IGNORE INTO processed_events (id, type, created, source, received_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(event.id, event.type, event.created, source, Math.floor(Date.now() / 1000))
    .run();
  if (inserted.meta.changes === 0) return false;
  try {
    await env.EVENTS.send(event);
  } catch (err) {
    await env.DB.prepare('DELETE FROM processed_events WHERE id = ?').bind(event.id).run();
    throw err;
  }
  return true;
}

/** Reads GET /v1/events from a day before the newest event seen, and queues the new ones. */
export async function catchUp(env: Env, now = Date.now()): Promise<{ listed: number; queued: number }> {
  if (!env.PURPLEUME_API_SECRET) return { listed: 0, queued: 0 };
  const newest = await env.DB.prepare('SELECT MAX(created) AS created FROM processed_events').first<{ created: number | null }>();
  const nowSeconds = Math.floor(now / 1000);
  const since = Math.max(nowSeconds - EVENTS_KEPT_SECONDS, (newest?.created ?? nowSeconds) - CATCH_UP_MARGIN_SECONDS);
  let cursor: string | undefined;
  let listed = 0;
  let queued = 0;
  do {
    const url = new URL('/v1/events', API_BASE);
    url.searchParams.set('since', new Date(since * 1000).toISOString());
    url.searchParams.set('limit', '200');
    if (cursor) url.searchParams.set('cursor', cursor);
    const res = await fetch(url, { headers: { authorization: `Bearer ${env.PURPLEUME_API_SECRET}` } });
    if (!res.ok) throw new Error(`GET /v1/events answered ${res.status}`);
    const page = (await res.json()) as { data: WebhookEvent[]; nextCursor?: string | null };
    for (const event of page.data) {
      listed++;
      if (await recordAndQueue(env, event, 'catch-up')) queued++;
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return { listed, queued };
}
