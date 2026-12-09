// purpleUMe's webhooks: a talk ends when the candidate leaves its room, so
// the recruiter is free again even if a page was closed.
import { verifyWebhookRequest, WebhookSignatureError, type HeadersLike, type WebhookEvent } from '@purpleume/server';

import { candidateIdentity } from './fair';
import { kv } from './kv';
import { endAndClose } from './talks';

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
    const ended = await endAndClose((t) => t.room === room.name && candidateIdentity(t.candidate) === participant.identity);
    return { status: 200, note: ended.length ? 'talk ended' : 'ignored' };
  }
  // Other event types, and types added later, are accepted and ignored.
  return { status: 200, note: 'ignored' };
}
