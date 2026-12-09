// POST /api/webhooks/purpleume: participant.joined and participant.left, for
// the attendance report.
import { handle, json, roomName } from '../_lib.js';
import { handleWebhook } from '../_attendance.js';
import { kv } from '../_kv.js';

export async function POST(request) {
  return handle(async () => {
    const secret = process.env.PURPLEUME_WEBHOOK_SECRET;
    if (!secret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return json({ error: 'webhooks are not set up' }, 500);
    }
    // The signature covers the exact bytes, so read the body as text, not as JSON.
    const result = await handleWebhook(await request.text(), request.headers, secret, kv(), roomName());
    return json({ received: result.status === 200 }, result.status);
  });
}
