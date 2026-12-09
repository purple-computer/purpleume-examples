// purpleUMe's webhook: when each visit's room started and finished, as
// purpleUMe saw it.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike, WebhookEvent } from '@purpleume/server';

import type { Kv } from './kv';
import { noteRoom, visitOfRoom } from './visits';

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
  if (event.type === 'room.started' || event.type === 'room.finished') {
    const id = visitOfRoom(event.data.room.name);
    const field = event.type === 'room.started' ? 'roomStartedAt' : 'roomFinishedAt';
    if (id && (await noteRoom(kv, id, field, event.created * 1000))) note = event.type;
  }
  // Remembered after it was applied: if applying failed, purpleUMe delivers it again.
  await kv.set(`event:${event.id}`, 1, 7 * 24 * 3600);
  return { status: 200, note };
}
