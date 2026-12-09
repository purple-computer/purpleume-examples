// POST /api/webhooks/purpleume: participant.joined and participant.left, for
// the attendance report.
import { kv, respond, room, webhookSecret } from '#lib/server/context.ts';
import { handleWebhook } from '#lib/server/attendance.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) =>
  respond(
    event,
    async () => {
      const secret = webhookSecret();
      if (!secret) {
        console.error('Set PURPLEUME_WEBHOOK_SECRET to receive webhooks (see the README).');
        return { status: 500, body: { error: 'webhooks are not set up' } };
      }
      // The raw bytes as received: request.json() would parse them, and the
      // signature covers the exact bytes.
      const raw = new Uint8Array(await event.request.arrayBuffer());
      const result = await handleWebhook(raw, event.request.headers, secret, kv(), room());
      return { status: result.status, body: { received: result.status === 200 } };
    },
    { session: false },
  );
