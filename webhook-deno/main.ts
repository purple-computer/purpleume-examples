// A purpleUMe webhook receiver on Deno.serve with Deno KV:
//   POST /webhooks/purpleume  verify, record the id and queue the event in one commit, answer 200
//   kv.listenQueue            the work, with the queue's retries
//   Deno.cron                 every 10 minutes, GET /v1/events for what the webhook missed
//   GET /healthz              200
import { PurpleumeClient, verifyWebhook, WebhookSignatureError } from '@purpleume/server';
import type { WebhookEvent } from '@purpleume/server';

import { chatNotifier, handleEvent } from './handle.ts';
import { catchUp, recordAndQueue } from './pipeline.ts';

const MAX_BODY_BYTES = 256 * 1024;

/** The whole HTTP side as one function, so the tests can call it without a port. */
export function createHandler(kv: Deno.Kv, webhookSecret: string): (request: Request) => Promise<Response> {
  return async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return new Response('ok');
    if (pathname !== '/webhooks/purpleume') return new Response('not found', { status: 404 });
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
    if (!webhookSecret) {
      console.error('Set PURPLEUME_WEBHOOK_SECRET (see the README).');
      return new Response('not configured', { status: 500 });
    }
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return new Response('too large', { status: 413 });

    // purpleume:excerpt start
    let event: WebhookEvent;
    try {
      // The exact bytes that were signed: not request.json(), not request.text().
      const rawBody = new Uint8Array(await request.arrayBuffer());
      event = verifyWebhook(rawBody, request.headers.get('purpleume-signature'), webhookSecret);
    } catch (err) {
      if (err instanceof WebhookSignatureError || err instanceof SyntaxError) {
        console.warn(`Rejected a delivery: ${err.message}`);
        return new Response('invalid signature', { status: 400 });
      }
      throw err;
    }
    // A copy seen before still gets a 2xx, which ends purpleUMe's retries.
    if (!(await recordAndQueue(kv, event, 'webhook'))) {
      console.log(`${event.id} (${event.type}) seen before, skipped`);
      return new Response('duplicate');
    }
    // The work happens in the queue listener; purpleUMe waits at most 10 seconds.
    return new Response('ok');
    // purpleume:excerpt end
  };
}

if (import.meta.main) {
  const webhookSecret = Deno.env.get('PURPLEUME_WEBHOOK_SECRET') ?? '';
  const apiSecret = Deno.env.get('PURPLEUME_API_SECRET');
  // KV is one SQLite file: the event ids, the queue and the presence.
  await Deno.mkdir('data', { recursive: true });
  const kv = await Deno.openKv(Deno.env.get('KV_PATH') || 'data/webhooks.kv');
  if (!webhookSecret) console.error('Set PURPLEUME_WEBHOOK_SECRET (see the README).');

  const notify = chatNotifier(Deno.env.get('TEAM_CHAT_WEBHOOK_URL'));
  // A handler that throws is called again later with the same message, per backoffSchedule.
  kv.listenQueue((event: WebhookEvent) => handleEvent(kv, event, notify));

  if (apiSecret) {
    const client = new PurpleumeClient({ apiSecret });
    Deno.cron('purpleume catch-up', '*/10 * * * *', async () => {
      const { listed, queued } = await catchUp(kv, client);
      console.log(`catch-up: ${listed} events listed, ${queued} new`);
    });
  }

  Deno.serve({ port: Number(Deno.env.get('PORT') || 8080), hostname: '0.0.0.0' }, createHandler(kv, webhookSecret));
}
