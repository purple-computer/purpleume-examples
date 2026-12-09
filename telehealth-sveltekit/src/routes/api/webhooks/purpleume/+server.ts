// POST /api/webhooks/purpleume: room.started and room.finished, for the times
// each visit really started and ended. Optional: the visits work without it.
import { handleWebhook } from '#lib/server/webhook.ts';
import { ConfigError, apiSecret, visitStore, webhookSecret } from '#lib/server/telehealth.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
  // The raw bytes as received: request.json() would parse them, and the
  // signature covers the exact bytes.
  const rawBody = new Uint8Array(await request.arrayBuffer());
  try {
    const { status, note } = await handleWebhook(rawBody, Object.fromEntries(request.headers), webhookSecret(), apiSecret(), visitStore());
    if (status >= 500) console.error(note);
    return new Response(null, { status });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return new Response(null, { status: 500 });
  }
};
