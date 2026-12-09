// POST /api/webhooks/purpleume: events from purpleUMe. Optional: without it
// flagged video is still blurred or blocked by purpleUMe, and people can still
// report each other.
import { receiveWebhook } from '#lib/server/moderation.ts';
import { ConfigError, purpleume, store, webhookSecret } from '#lib/server/random-chat.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request }) => {
  // The raw bytes as received: request.json() would parse them, and the
  // signature covers the exact bytes.
  const rawBody = new Uint8Array(await request.arrayBuffer());
  try {
    const status = await receiveWebhook(rawBody, Object.fromEntries(request.headers), webhookSecret(), store(), purpleume());
    return new Response(null, { status });
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    return new Response(null, { status: 500 });
  }
};
