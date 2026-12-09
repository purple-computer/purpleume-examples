// POST /api/webhook: the live path. Deliveries are verified on the raw body
// and go through the same claim and the same handler as the catch-up, so an
// event that arrives both ways runs once. A webhook does not move caughtUp:
// an event missed before it must still be read by the catch-up.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { handleOnce } from '../lib/catch-up.js';
import { handleEvent } from '../lib/handle-event.js';
import { ConfigError, json } from '../lib/http.js';
import { store as defaultStore } from '../lib/store.js';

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
        event = verifyWebhookRequest(raw, request.headers, webhookSecret);
      } catch (err) {
        if (err instanceof WebhookSignatureError) {
          console.warn(`Rejected a delivery: ${err.reason}`);
          return json({ error: 'invalid signature' }, 400);
        }
        throw err;
      }
      try {
        const ran = await handleOnce(store(), event, handle, 'webhook');
        return json({ id: event.id, status: ran ? 'handled' : 'duplicate' });
      } catch (err) {
        // The id was released: purpleUMe retries, or the catch-up reads it.
        console.error(`Could not handle ${event.id}:`, err);
        return json({ error: 'try again later' }, 500);
      }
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
