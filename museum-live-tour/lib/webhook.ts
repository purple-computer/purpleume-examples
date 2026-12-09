// purpleUMe's webhooks: participant.joined counts the visitors of each tour.
import { verifyWebhookRequest, WebhookSignatureError, type HeadersLike, type WebhookEvent } from '@purpleume/server';

import { kv } from './kv';
import { countArrival } from './tours';

export async function handleWebhook(rawBody: string, headers: HeadersLike, secret: string, now?: Date): Promise<{ status: number; note: string }> {
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, secret, now ? { now } : {});
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: the event id is remembered for a week.
  if (!(await kv().add(`event:${event.id}`, 1, 7 * 24 * 3600))) return { status: 200, note: 'duplicate' };
  if (event.type === 'participant.joined' && event.data.room.name.startsWith('tour-')) {
    await countArrival(event.data.room.name, event.data.participant.identity);
    return { status: 200, note: 'counted' };
  }
  // Other event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}
