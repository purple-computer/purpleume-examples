import { handlePurpleumeWebhook } from '../../lib/purpleume-webhook';

// POST /api/webhooks/purpleume: participant.joined and participant.left from
// purpleUMe. The minutes of a reading are counted from these.
export default defineFortuneHandler(async (event) => {
  const secret = setting('purpleumeWebhookSecret', 'PURPLEUME_WEBHOOK_SECRET');
  if (!secret) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
    return answer(event, { status: 500, body: { received: false } });
  }
  // The signature covers the exact text, so read the raw body, not readBody().
  const raw = (await readRawBody(event, 'utf8')) ?? '';
  const result = await handlePurpleumeWebhook(raw, event.headers, secret, useStore());
  sweepSoon(event);
  return answer(event, { status: result.status, body: { received: result.status === 200 } });
});
