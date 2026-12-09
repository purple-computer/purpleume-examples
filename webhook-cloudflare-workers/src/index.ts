// A purpleUMe webhook receiver on Cloudflare Workers:
//   fetch      POST /webhooks/purpleume: verify, record the id in D1, queue, answer 200
//   queue      the work, with the queue's retries
//   scheduled  every 10 minutes, GET /v1/events for what the webhook missed
import { handleEvent } from './handle';
import { catchUp, recordAndQueue } from './pipeline';
import { SignatureError, verifyWebhook } from './verify';
import type { WebhookEvent } from './verify';

export interface Env {
  DB: D1Database;
  EVENTS: Queue<WebhookEvent>;
  /** The endpoint's signing secret (whsec_...): `wrangler secret put PURPLEUME_WEBHOOK_SECRET`. */
  PURPLEUME_WEBHOOK_SECRET: string;
  /** Optional: an API key secret (pum_sk_...) for the catch-up from GET /v1/events. */
  PURPLEUME_API_SECRET?: string;
}

const MAX_BODY_BYTES = 256 * 1024;

async function receive(request: Request, env: Env): Promise<Response> {
  if (!env.PURPLEUME_WEBHOOK_SECRET) {
    console.error('Set PURPLEUME_WEBHOOK_SECRET (see the README).');
    return new Response('not configured', { status: 500 });
  }
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return new Response('too large', { status: 413 });

  // purpleume:excerpt start
  let event: WebhookEvent;
  try {
    // The exact bytes that were signed: not request.json(), not request.text().
    const rawBody = await request.arrayBuffer();
    event = await verifyWebhook(rawBody, request.headers.get('purpleume-signature'), env.PURPLEUME_WEBHOOK_SECRET);
  } catch (err) {
    if (err instanceof SignatureError || err instanceof SyntaxError) {
      console.warn(`Rejected a delivery: ${err.message}`);
      return new Response('invalid signature', { status: 400 });
    }
    throw err;
  }

  // D1's primary key decides which of two copies is first. A copy seen
  // before still gets a 2xx, which ends purpleUMe's retries.
  if (!(await recordAndQueue(env, event, 'webhook'))) {
    console.log(`${event.id} (${event.type}) seen before, skipped`);
    return new Response('duplicate', { status: 200 });
  }
  // The work happens in the queue consumer; purpleUMe waits at most 10 seconds.
  return new Response('ok', { status: 200 });
  // purpleume:excerpt end
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/healthz') return new Response('ok');
    if (pathname !== '/webhooks/purpleume') return new Response('not found', { status: 404 });
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
    return receive(request, env);
  },

  // One message per event. A message that throws is retried by the queue (up
  // to max_retries), the others of the batch are acknowledged one by one.
  async queue(batch, env): Promise<void> {
    for (const message of batch.messages) {
      try {
        await handleEvent(env.DB, message.body);
        message.ack();
      } catch (err) {
        console.error(`Could not handle ${message.body.id}:`, err);
        message.retry({ delaySeconds: 30 });
      }
    }
  },

  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(
      catchUp(env).then(({ listed, queued }) => console.log(`catch-up: ${listed} events listed, ${queued} new`)),
    );
  },
} satisfies ExportedHandler<Env, WebhookEvent>;
