// purpleUMe's webhook: when the host and the client were actually in the
// booking's room, to settle no-show disputes.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import { addPresence, bookingOfRoom, getBooking, save } from './bookings';
import type { Kv } from './kv';

export async function handleWebhook(rawBody: string, headers: HeadersLike, secret: string, kv: Kv, now?: Date): Promise<{ status: number; note: string }> {
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: an event id seen before is skipped.
  if (await kv.get(`event:${event.id}`)) return { status: 200, note: 'duplicate' };

  let note = 'ignored';
  if (event.type === 'participant.joined' || event.type === 'participant.left') {
    const id = bookingOfRoom(event.data.room.name);
    const booking = id ? await getBooking(kv, id) : null;
    if (booking) {
      const { sid, identity } = event.data.participant;
      const at = event.created * 1000;
      await save(kv, addPresence(booking, event.type === 'participant.joined' ? { sid, identity, joinedAt: at } : { sid, identity, leftAt: at }));
      note = event.type === 'participant.joined' ? 'joined' : 'left';
    }
  }
  // Remembered after it was applied: if applying failed, purpleUMe delivers it again.
  await kv.add(`event:${event.id}`, 1, 7 * 24 * 3600);
  return { status: 200, note };
}
