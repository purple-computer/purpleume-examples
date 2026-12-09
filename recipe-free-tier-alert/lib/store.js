// What the endpoint remembers: which event ids it has handled, and the alert
// that is open on the admin page until someone acknowledges it.
//
// An event id goes (none) --claim--> processing --done--> done (kept 30 days).
// claim() is one atomic "set if not there" (Redis SET NX), so two copies of a
// delivery arriving at the same moment cannot both send the alert. When the
// handler fails, release() lets purpleUMe's retry try again.
//
// Kept in Upstash Redis when it is configured, in memory otherwise. Memory is
// for one process on your computer: on Vercel each request can run in another
// instance, so Redis is required there.
import { ConfigError } from './http.js';

export const DONE_SECONDS = 30 * 24 * 3600; // a delivery can be resent for 30 days
export const PROCESSING_SECONDS = 60;
const ALERT_KEY = 'free-tier-alert:open';
const key = (id) => `free-tier-alert:event:${id}`;

export class MemoryStore {
  #ids = new Map(); // id -> { state, until }
  #alert = null;
  async claim(id, now = Date.now()) {
    const e = this.#ids.get(id);
    if (e && e.until > now) return e.state;
    this.#ids.set(id, { state: 'processing', until: now + PROCESSING_SECONDS * 1000 });
    return 'claimed';
  }
  async done(id, now = Date.now()) { this.#ids.set(id, { state: 'done', until: now + DONE_SECONDS * 1000 }); }
  async release(id) { this.#ids.delete(id); }
  async getAlert() { return this.#alert; }
  async setAlert(alert) { this.#alert = alert; }
  async clearAlert() { this.#alert = null; }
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
    if ((await this.#cmd('SET', key(id), 'processing', 'NX', 'EX', PROCESSING_SECONDS)) === 'OK') return 'claimed';
    return (await this.#cmd('GET', key(id))) ?? 'processing';
  }
  async done(id) { await this.#cmd('SET', key(id), 'done', 'EX', DONE_SECONDS); }
  async release(id) { await this.#cmd('DEL', key(id)); }
  async getAlert() {
    const raw = await this.#cmd('GET', ALERT_KEY);
    return raw ? JSON.parse(raw) : null;
  }
  async setAlert(alert) { await this.#cmd('SET', ALERT_KEY, JSON.stringify(alert)); }
  async clearAlert() { await this.#cmd('DEL', ALERT_KEY); }
}

export function store() {
  if (globalThis.freeTierAlertStore) return globalThis.freeTierAlertStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return (globalThis.freeTierAlertStore = new RedisStore(url, token));
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard)');
  return (globalThis.freeTierAlertStore = new MemoryStore());
}
