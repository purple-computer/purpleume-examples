// purpleUMe's webhook: new flags and pauses of moderation, for the console's feed.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import type { FeedItem, Store } from './store';

export type WebhookResult = { status: number; note: string };

/**
 * Verifies a delivery on the exact text of the body and puts it in the feed.
 * The feed keeps each event id once, so a repeated delivery changes nothing.
 * Event types the console does not show are accepted and ignored.
 *
 * `options.now` is for the tests (the signature's age is checked against it).
 */
export async function handlePurpleumeWebhook(rawBody: string, headers: HeadersLike, secret: string, store: Store, options: { now?: Date } = {}): Promise<WebhookResult> {
  let event: WebhookEvent;
  try {
    event = verifyWebhookRequest(rawBody, headers, secret, options.now ? { now: options.now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }

  let item: FeedItem | null = null;
  const at = event.created * 1000;
  if (event.type === 'moderation.flagged') {
    const d = event.data;
    item = {
      kind: 'flagged',
      id: event.id,
      at,
      incidentId: d.incidentId,
      room: d.room.name ?? '',
      identity: d.participant.identity ?? '',
      category: d.category,
      action: d.action,
      score: d.score,
    };
  } else if (event.type === 'moderation.paused') {
    const d = event.data;
    item = { kind: 'paused', id: event.id, at, reason: d.reason, room: d.room?.name ?? null, resumesAt: d.resumesAt };
  } else if (event.type === 'moderation.resumed') {
    const d = event.data;
    item = { kind: 'resumed', id: event.id, at, reason: d.reason, room: d.room?.name ?? null, resumesAt: null };
  }
  if (!item) return { status: 200, note: 'ignored' };
  const added = await store.addToFeed(item);
  console.log(JSON.stringify({ event: event.type, id: event.id, result: added ? 'added' : 'duplicate' }));
  return { status: 200, note: added ? 'added' : 'duplicate' };
}
