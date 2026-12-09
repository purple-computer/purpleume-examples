import { handleWebhook } from '../../lib/webhook';

// POST /api/webhooks/purpleume: participant.joined (the recorder is in) and
// room.finished (the interview is over).
export default defineInterviewHandler(async (event) => {
  const secret = webhookSecret();
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
    return answer(event, { status: 500, body: { error: 'webhooks are not set up' } });
  }
  // The signature covers the exact text: read the raw body, not readBody().
  const raw = (await readRawBody(event, 'utf8')) ?? '';
  const result = await handleWebhook(raw, event.headers, secret, useKv());
  return answer(event, { status: result.status, body: { received: result.status === 200 } });
});
