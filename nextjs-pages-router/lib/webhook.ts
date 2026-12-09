import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';
import type { HeadersLike } from '@purpleume/server';

import { record } from './history';

/** Verifies one delivery and records it. The route only reads the body. */
export function handleWebhook(raw: Buffer | string, headers: HeadersLike, secret: string): { status: number; note: string } {
  let event;
  try {
    // The signature covers the exact bytes, so this needs the raw body.
    event = verifyWebhookRequest(raw, headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return { status: 400, note: 'bad signature' };
    throw err;
  }
  // A delivery can arrive twice; record() skips an event id it has seen.
  if (!record(event)) return { status: 204, note: 'duplicate' };
  return { status: 204, note: event.type };
}
