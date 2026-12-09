// POST /api/webhooks/purpleume: participant.joined and participant.left, for
// the attendance report.
import { handleWebhook } from '../../lib/attendance';

export default defineWebinarHandler(
  async (event) => {
    const { webhookSecret, room } = webinarSettings();
    if (!webhookSecret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
      return { status: 500, body: { error: 'webhooks are not set up' } };
    }
    // The raw bytes as received: readBody() would parse and re-encode them,
    // and the signature would no longer match.
    const raw = (await readRawBody(event, false)) ?? new Uint8Array();
    const result = await handleWebhook(raw, getRequestHeaders(event), webhookSecret, useKv(), room);
    return { status: result.status, body: { received: result.status === 200 } };
  },
  { session: false },
);
