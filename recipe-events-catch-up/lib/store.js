// What the catch-up and the webhook endpoint share:
//
// - the event ids already handled, by either path. claim() is one atomic
//   "set if not there" (Redis SET NX), so an event that arrives by webhook
//   while the catch-up reads it runs once;
// - caughtUp: the created time (Unix seconds) of the newest event the
//   catch-up has read. The next run starts a little before it;
// - a lock, so two runs (a cron and a button, or two instances) do not read
//   the same events at the same time.
//
// Kept in Upstash Redis when it is configured, in memory otherwise. Memory is
// for one process on your computer: on Vercel each request can run in another
// instance, so Redis is required there.
import { randomUUID } from 'node:crypto';

import { ConfigError } from './http.js';

export const DONE_SECONDS = 31 * 24 * 3600; // events are kept 30 days
export const PROCESSING_SECONDS = 60;
export const LOCK_SECONDS = 300;
const P = 'events-catch-up';

export class MemoryStore {
  #ids = new Map(); // id -> { state, until }
  #caughtUp = 0;
  #lock = null; // { token, until }
  async claim(id, now = Date.now()) {
    const e = this.#ids.get(id);
    if (e && e.until > now) return e.state;
    this.#ids.set(id, { state: 'processing', until: now + PROCESSING_SECONDS * 1000 });
    return 'claimed';
  }
  async done(id, now = Date.now()) { this.#ids.set(id, { state: 'done', until: now + DONE_SECONDS * 1000 }); }
  async release(id) { this.#ids.delete(id); }
  async caughtUp() { return this.#caughtUp; }
  async setCaughtUp(created) { this.#caughtUp = Math.max(this.#caughtUp, created); }
  async lock(now = Date.now()) {
    if (this.#lock && this.#lock.until > now) return null;
    this.#lock = { token: randomUUID(), until: now + LOCK_SECONDS * 1000 };
    return this.#lock.token;
  }
  async unlock(token) { if (this.#lock?.token === token) this.#lock = null; }
}

// Upstash's REST API: one command per request, as a JSON array.
export class RedisStore {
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
    if ((await this.#cmd('SET', `${P}:event:${id}`, 'processing', 'NX', 'EX', PROCESSING_SECONDS)) === 'OK') return 'claimed';
    return (await this.#cmd('GET', `${P}:event:${id}`)) ?? 'processing';
  }
  async done(id) { await this.#cmd('SET', `${P}:event:${id}`, 'done', 'EX', DONE_SECONDS); }
  async release(id) { await this.#cmd('DEL', `${P}:event:${id}`); }
  async caughtUp() { return Number((await this.#cmd('GET', `${P}:caught-up`)) ?? 0); }
  async setCaughtUp(created) {
    // Only one run holds the lock, so a read and a write are enough here.
    if (created > (await this.caughtUp())) await this.#cmd('SET', `${P}:caught-up`, String(created));
  }
  async lock() {
    const token = randomUUID();
    return (await this.#cmd('SET', `${P}:lock`, token, 'NX', 'EX', LOCK_SECONDS)) === 'OK' ? token : null;
  }
  async unlock(token) {
    // Delete the lock only if it is still ours (it may have run out and been taken).
    await this.#cmd('EVAL', "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0", 1, `${P}:lock`, token);
  }
}

export function store() {
  if (globalThis.eventsCatchUpStore) return globalThis.eventsCatchUpStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return (globalThis.eventsCatchUpStore = new RedisStore(url, token));
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard)');
  return (globalThis.eventsCatchUpStore = new MemoryStore());
}
