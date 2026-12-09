// POST /api/webhooks: room.started and room.finished, verified with the SDK.
import { WebhookSignatureError, verifyWebhookRequest } from '@purpleume/server';

/** Event ids seen in the last day: deliveries are retried for about that long. */
export class SeenIds {
  #ids = new Map<string, number>();
  constructor(private readonly keepMs = 24 * 3600 * 1000) {}
  /** True the first time an id is added. */
  add(id: string, now = Date.now()): boolean {
    for (const [k, at] of this.#ids) {
      if (now - at < this.keepMs) break; // a Map keeps the order of insertion
      this.#ids.delete(k);
    }
    if (this.#ids.has(id)) return false;
    this.#ids.set(id, now);
    return true;
  }
}

const MAX_BODY_BYTES = 256 * 1024;

export async function receiveWebhook(req: Request, secret: string, seen: SeenIds): Promise<Response> {
  if (!secret) return new Response('Set PURPLEUME_WEBHOOK_SECRET', { status: 500 });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return new Response('too large', { status: 413 });
  let event;
  try {
    // The exact bytes that were signed: not req.json(), not req.text().
    event = verifyWebhookRequest(new Uint8Array(await req.arrayBuffer()), req.headers, secret);
  } catch (err) {
    if (err instanceof WebhookSignatureError) {
      console.warn(`Rejected a delivery: ${err.message}`);
      return new Response('invalid signature', { status: 400 });
    }
    throw err;
  }
  // A copy seen before still gets a 2xx, which ends purpleUMe's retries.
  if (!seen.add(event.id)) return new Response('duplicate');
  if (event.type === 'room.started') console.log(`room ${event.data.room.name} started`);
  if (event.type === 'room.finished') {
    const u = event.data.usage;
    console.log(`room ${event.data.room.name} finished: ${u?.durationSeconds ?? '?'} s, ${u?.participantMinutes ?? '?'} participant minutes`);
  }
  return new Response('ok');
}
