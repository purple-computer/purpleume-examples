// POST /api/webhook: purpleUMe webhook deliveries. On participant.joined the
// server sends a welcome notice to that participant only.
//
// The signature covers the raw body, so the body is read as bytes and checked
// before anything else. Deliveries can repeat; each event id is handled once.
import { ApiError, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { ConfigError, json } from '../lib/http.js';
import { sendNotice } from '../lib/notice.js';
import { webhookSecret } from '../lib/purpleume.js';

const MAX_BODY = 1024 * 1024;

// Event ids already handled, in memory. On Vercel each instance keeps its own
// list; use a shared store (Redis SET NX) when a repeat must never get through.
const seen = new Set();
function firstTime(id) {
  if (seen.has(id)) return false;
  if (seen.size >= 10_000) seen.delete(seen.values().next().value);
  seen.add(id);
  return true;
}

export function welcomeText(name) {
  return `Welcome${name ? `, ${name}` : ''}. Notices from the organisers appear here.`;
}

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
    if (!firstTime(event.id)) return json({ id: event.id, status: 'duplicate' });

    if (event.type === 'participant.joined') {
      const { room, participant } = event.data;
      try {
        await sendNotice(room.name, 'welcome', welcomeText(participant.name), [participant.identity]);
      } catch (err) {
        // Left again before the welcome went out: nothing to retry.
        if (err instanceof ApiError && err.code === 'not_found') return json({ id: event.id, status: 'not in the room' });
        seen.delete(event.id); // purpleUMe retries with the same id
        console.error(`Could not welcome ${participant.identity}:`, err);
        return json({ error: 'try again later' }, 500);
      }
    }
    // Any other event type: answer 200 so it is not delivered again.
    return json({ id: event.id, status: 'handled' });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
