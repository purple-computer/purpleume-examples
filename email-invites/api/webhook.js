// POST /api/webhook: purpleUMe webhook deliveries. participant.joined of an
// invitee marks the invite as attended.
//
// The signature covers the raw body, so the body is read as bytes and checked
// before anything else. Deliveries can repeat: writing attendedAt once is the
// same as writing it twice.
import { verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

import { webhookSecret } from '../lib/config.js';
import { ConfigError, json } from '../lib/http.js';
import { inviteIdOf } from '../lib/links.js';
import { getInvite, updateInvite } from '../lib/store.js';

const MAX_BODY = 1024 * 1024;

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
    if (event.type === 'participant.joined') {
      const id = inviteIdOf(event.data.participant?.identity);
      const invite = id ? await getInvite(id) : null;
      if (invite && invite.room === event.data.room?.name && !invite.attendedAt) {
        await updateInvite(id, { attendedAt: new Date(event.created * 1000).toISOString() });
        return json({ id: event.id, status: 'attended' });
      }
    }
    // Any other event: answer 200 so it is not delivered again.
    return json({ id: event.id, status: 'handled' });
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    throw err;
  }
}
