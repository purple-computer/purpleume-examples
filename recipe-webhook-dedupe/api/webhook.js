// POST /api/webhook: purpleUMe webhook deliveries, each event handled once.
//
// 1. Read the raw body: the signature covers those exact bytes.
// 2. Verify the signature before parsing or touching any data.
// 3. Claim the event id; a copy that was already handled, or is being handled
//    right now, gets 200 without running the handler again.
// 4. Handle it, mark the id done, answer 200. If the handler fails, release
//    the id and answer 500: purpleUMe retries with the same id.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { handleEvent } from '../lib/handle-event.js';
import { ConfigError, json } from '../lib/http.js';
import { processedStore } from '../lib/processed.js';

const MAX_BODY = 1024 * 1024;

/** The handler with its parts passed in, so the tests can run it. */
export function createWebhookHandler({ secret, store, handle }) {
  return async (request) => {
    try {
      const webhookSecret = secret();
      if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'too large' }, 413);
      const raw = new Uint8Array(await request.arrayBuffer());
      if (raw.byteLength > MAX_BODY) return json({ error: 'too large' }, 413);

      // purpleume:excerpt start
      let event;
      try {
        // Checks the HMAC and that the timestamp is at most 5 minutes off,
        // then parses the JSON.
        event = verifyWebhookRequest(raw, request.headers, webhookSecret);
      } catch (err) {
        if (err instanceof WebhookSignatureError) {
          console.warn(`Rejected a delivery: ${err.reason}`);
          return json({ error: 'invalid signature' }, 400);
        }
        throw err;
      }

      const processed = store();
      const claim = await processed.claim(event.id);
      if (claim !== 'claimed') {
        // Any 2xx ends the retries, for a duplicate too.
        console.log(`${event.id} ${event.type}: ${claim === 'done' ? 'already handled' : 'being handled'}, skipped`);
        return json({ id: event.id, status: claim === 'done' ? 'duplicate' : 'in_progress' });
      }
      try {
        await handle(event);
      } catch (err) {
        await processed.release(event.id);
        console.error(`Could not handle ${event.id}:`, err);
        return json({ error: 'try again later' }, 500);
      }
      await processed.done(event.id);
      return json({ id: event.id, status: 'handled' });
      // purpleume:excerpt end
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

export const POST = createWebhookHandler({ secret: webhookSecret, store: processedStore, handle: handleEvent });
