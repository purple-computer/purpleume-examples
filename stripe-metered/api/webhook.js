// POST /api/webhook: purpleUMe webhook deliveries. Each participant.left
// carries how long that participant stayed (durationSeconds); it becomes one
// Stripe meter event for the customer who owns the room.
//
// The signature covers the raw body, so the body is read as bytes and checked
// before anything else.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { reportStay } from '../lib/billing.js';
import { webhookSecret } from '../lib/config.js';
import { ConfigError, json } from '../lib/http.js';

const MAX_BODY = 1024 * 1024;

// Event ids already reported, in memory: saves a call to Stripe for a repeat.
// Stripe's identifier check is what keeps a repeat from being billed, also
// when it lands on another instance.
const seen = new Set();

export async function POST(request) {
  try {
    const secret = webhookSecret();
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > MAX_BODY) return json({ error: 'too large' }, 413);

    let event;
    try {
      event = verifyWebhookRequest(raw, request.headers, secret);
    } catch (err) {
      if (err instanceof WebhookSignatureError) {
        console.warn(`Rejected a delivery: ${err.reason}`);
        return json({ error: 'invalid signature' }, 400);
      }
      throw err;
    }
    if (seen.has(event.id)) return json({ id: event.id, status: 'duplicate' });

    // Deliveries are not ordered, and that does not matter here: a
    // participant.left already holds the whole stay.
    if (event.type !== 'participant.left') return json({ id: event.id, status: 'ignored' });
    try {
      const result = await reportStay(event);
      if (seen.size >= 10_000) seen.delete(seen.values().next().value);
      seen.add(event.id);
      return json({ id: event.id, ...result });
    } catch (err) {
      if (err instanceof ConfigError) throw err;
      // Stripe could not be reached: answer 500 and purpleUMe retries with the same id.
      console.error(`Could not report ${event.id}:`, err.message);
      return json({ error: 'try again later' }, 500);
    }
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
