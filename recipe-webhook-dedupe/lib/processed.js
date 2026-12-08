// Which event ids have been processed. Each id goes through three states:
//
//   (none) --claim--> processing --done--> done      (kept 30 days)
//                          |
//                          +--release--> (none)      (the handler failed; a retry may try again)
//
// claim() is one atomic "set if not there" (Redis SET NX), so when two copies
// of a delivery arrive at the same moment, only one of them runs the handler.
// A SELECT followed by an INSERT would let both through.
//
// Kept in Upstash Redis when it is configured, in memory otherwise. Memory is
// for one process on your computer: on Vercel each request can run in another
// instance, so Redis is required there.
import { ConfigError } from './http.js';

// A delivery can be resent for 30 days, so an id must be remembered as long.
export const DONE_SECONDS = 30 * 24 * 3600;
// If the process dies while handling, the claim runs out and a retry can
// take over. Longer than the slowest handler, shorter than the first retry.
export const PROCESSING_SECONDS = 60;

const key = (id) => `webhook-event:${id}`;

export class MemoryProcessed {
  #ids = new Map(); // id -> { state, until }
  #live(id, now) {
    const e = this.#ids.get(id);
    if (e && e.until <= now) this.#ids.delete(id);
    return this.#ids.get(id);
  }
  /** 'claimed' when this caller may process the event, else 'done' or 'processing'. */
  async claim(id, now = Date.now()) {
    const e = this.#live(id, now);
    if (e) return e.state;
    this.#ids.set(id, { state: 'processing', until: now + PROCESSING_SECONDS * 1000 });
    return 'claimed';
  }
  async done(id, now = Date.now()) { this.#ids.set(id, { state: 'done', until: now + DONE_SECONDS * 1000 }); }
  async release(id) { this.#ids.delete(id); }
}

// Upstash's REST API: one command per request, as a JSON array.
export class RedisProcessed {
  constructor(url, token) { this.url = url; this.token = token; }
  async #cmd(...args) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(`Redis: ${body.error ?? res.status}`);
    return body.result;
  }
  async claim(id) {
    if ((await this.#cmd('SET', key(id), 'processing', 'NX', 'EX', PROCESSING_SECONDS)) === 'OK') return 'claimed';
    // Gone in between (expired or released): treat as busy; the sender retries.
    return (await this.#cmd('GET', key(id))) ?? 'processing';
  }
  async done(id) { await this.#cmd('SET', key(id), 'done', 'EX', DONE_SECONDS); }
  async release(id) { await this.#cmd('DEL', key(id)); }
}

export function processedStore() {
  if (globalThis.webhookDedupeStore) return globalThis.webhookDedupeStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return (globalThis.webhookDedupeStore = new RedisProcessed(url, token));
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard)');
  return (globalThis.webhookDedupeStore = new MemoryProcessed());
}
