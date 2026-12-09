// POST /api/webhook: purpleUMe webhook deliveries. The signature is checked on
// the raw body, each event id is handled once, and moderation events become
// messages in Slack or Discord (lib/alerts.js).
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { ConfigError, json } from '../lib/http.js';
import { store as defaultStore } from '../lib/store.js';
import { handleEvent } from '../lib/alerts.js';

const MAX_BODY = 1024 * 1024;

/** The handler with its parts passed in, so the tests can run it. */
export function createWebhookHandler({ secret, store, handle }) {
  return async (request) => {
    try {
      const webhookSecret = secret();
      if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'too large' }, 413);
      const raw = new Uint8Array(await request.arrayBuffer());
      if (raw.byteLength > MAX_BODY) return json({ error: 'too large' }, 413);

      let event;
      try {
        // The HMAC of these exact bytes, and a timestamp at most 5 minutes off.
        event = verifyWebhookRequest(raw, request.headers, webhookSecret);
      } catch (err) {
        if (err instanceof WebhookSignatureError) {
          console.warn(`Rejected a delivery: ${err.reason}`);
          return json({ error: 'invalid signature' }, 400);
        }
        throw err;
      }

      const s = store();
      const claim = await s.claim(event.id);
      // Already handled, or being handled now: any 2xx ends the retries.
      if (claim !== 'claimed') return json({ id: event.id, status: claim === 'done' ? 'duplicate' : 'in_progress' });
      let result;
      try {
        result = await handle(event, { store: s });
      } catch (err) {
        await s.release(event.id);
        console.error(`Could not handle ${event.id}:`, err);
        return json({ error: 'try again later' }, 500);
      }
      await s.done(event.id);
      return json({ id: event.id, status: result });
    } catch (err) {
      if (err instanceof ConfigError) {
        console.error(err.message);
        return json({ error: err.message }, 500);
      }
      throw err;
    }
  };
}

function webhookSecret() {
  const s = process.env.PURPLEUME_WEBHOOK_SECRET;
  if (!s) throw new ConfigError('Set PURPLEUME_WEBHOOK_SECRET on the server (see .env.example)');
  return s;
}

export const POST = createWebhookHandler({ secret: webhookSecret, store: defaultStore, handle: handleEvent });
