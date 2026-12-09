// purpleUMe's webhook: when each visit's room started and finished, as
// purpleUMe saw it. With no SvelteKit in it, so the tests can call it with
// deliveries they sign themselves.
import { verifyWebhookRequest, WebhookSignatureError, type WebhookEvent } from '@purpleume/server';

import { visitOfRoom } from './session.ts';
import type { Store } from './store.ts';

type Headers = Record<string, string | undefined>;

export async function handleWebhook(
  rawBody: string | Uint8Array,
  headers: Headers,
  webhookSecret: string,
  apiSecret: string,
  store: Store,
): Promise<{ status: number; note: string }> {
  if (!webhookSecret) return { status: 500, note: 'Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see .env.example).' };
  let event: WebhookEvent;
  try {
    // The signature covers the exact bytes of the body.
    event = verifyWebhookRequest(rawBody, headers, webhookSecret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: `bad signature: ${err.reason}` };
    throw err;
  }
  // Deliveries can repeat: an event id seen before is skipped.
  if (!(await store.firstDelivery(event.id))) return { status: 204, note: 'duplicate' };

  if (event.type === 'room.started' || event.type === 'room.finished') {
    const id = visitOfRoom(apiSecret, event.data.room.name);
    const field = event.type === 'room.started' ? 'roomStartedAt' : 'roomFinishedAt';
    if (id && (await store.noteRoom(id, field, event.created * 1000))) return { status: 204, note: event.type };
  }
  return { status: 204, note: 'ignored' };
}
