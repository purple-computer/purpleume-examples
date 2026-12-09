// purpleUMe's webhook: who joined and left each booking's room.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import { bookingOfRoom } from './store';
import type { Store } from './store';

const EVENT_SECONDS = 7 * 24 * 3600;

export type WebhookResult = { status: number; note: string };

/**
 * Verifies a delivery from purpleUMe and records participant.joined and
 * participant.left of the booking rooms. `rawBody` is the exact text of the
 * request: the signature covers it. Other event types and other rooms are
 * accepted and ignored.
 */
export async function handlePurpleumeWebhook(rawBody: string, headers: HeadersLike, secret: string, store: Store, now?: Date): Promise<WebhookResult> {
  let event: WebhookEvent;
  try {
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat. A repeat that gets past this check (two at the
  // same moment) does no harm: attendance pairs events by connection.
  const key = `purpleume:${event.id}`;
  if (await store.seen(key)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  if (event.type === 'participant.joined' || event.type === 'participant.left') {
    const bookingId = bookingOfRoom(event.data.room.name);
    const who = event.data.participant.identity;
    if (bookingId && (who === 'coach' || who === 'client') && (await store.booking(bookingId))) {
      const kind = event.type === 'participant.joined' ? 'joined' : 'left';
      await store.addPresence(bookingId, { who, kind, sid: event.data.participant.sid, at: event.created * 1000 });
      note = `${who} ${kind}`;
    }
  }
  // Remembered after it was applied: if applying failed, purpleUMe delivers it again.
  await store.remember(key, EVENT_SECONDS);
  console.log(JSON.stringify({ event: event.type, id: event.id, result: note }));
  return { status: 200, note };
}
