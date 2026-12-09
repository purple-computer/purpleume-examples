// purpleUMe's webhooks: a request is finished when the guest leaves the call
// or the room ends, even if the desk page was closed meanwhile.
import { verifyWebhookRequest, WebhookSignatureError, type HeadersLike, type WebhookEvent } from '@purpleume/server';

import { finish, guestIdentity } from './desk';
import { kv } from './kv';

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

  if (event.type === 'participant.left') {
    const { room, participant } = event.data;
    const ended = await finish((r) => r.room === room.name && guestIdentity(r.id) === participant.identity);
    return { status: 200, note: ended ? 'guest left' : 'ignored' };
  }
  if (event.type === 'room.finished') {
    const ended = await finish((r) => r.room === event.data.room.name);
    return { status: 200, note: ended ? 'room finished' : 'ignored' };
  }
  // Other event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}
