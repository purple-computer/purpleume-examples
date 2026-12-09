// What the service remembers: which event ids it has handled, and how many
// flags each room raised since its last message.
//
// An event id goes (none) --claim--> processing --done--> done (kept 30 days).
// claim() is one atomic "set if not there" (Redis SET NX), so two copies of a
// delivery arriving at the same moment cannot both post. When posting fails,
// release() lets purpleUMe's retry try again.
//
// A room's window: the first flag opens it (SET NX with an expiry) and is
// posted; later flags in the window are only counted. The next flag after the
// window posts again and says how many were held back.
//
// Kept in Upstash Redis when it is configured, in memory otherwise. Memory is
// for one process on your computer: on Vercel each request can run in another
// instance, so Redis is required there.
import { ConfigError } from './http.js';

export const DONE_SECONDS = 30 * 24 * 3600; // a delivery can be resent for 30 days
export const PROCESSING_SECONDS = 60;
const HELD_SECONDS = 24 * 3600;
const key = (id) => `moderation-alerts:event:${id}`;
const windowKey = (room) => `moderation-alerts:window:${room}`;
const heldKey = (room) => `moderation-alerts:held:${room}`;

export class MemoryStore {
  #ids = new Map(); // id -> { state, until }
  #windows = new Map(); // room -> until
  #held = new Map(); // room -> count
  async claim(id, now = Date.now()) {
    const e = this.#ids.get(id);
    if (e && e.until > now) return e.state;
    this.#ids.set(id, { state: 'processing', until: now + PROCESSING_SECONDS * 1000 });
    return 'claimed';
  }
  async done(id, now = Date.now()) { this.#ids.set(id, { state: 'done', until: now + DONE_SECONDS * 1000 }); }
  async release(id) { this.#ids.delete(id); }
  /** { post: true, held: n } for the first flag of a window, else { post: false }. */
  async roomFlag(room, windowSeconds, now = Date.now()) {
    if ((this.#windows.get(room) ?? 0) > now) {
      this.#held.set(room, (this.#held.get(room) ?? 0) + 1);
      return { post: false };
    }
    this.#windows.set(room, now + windowSeconds * 1000);
    const held = this.#held.get(room) ?? 0;
    this.#held.delete(room);
    return { post: true, held };
  }
  /** Undoes roomFlag when the post failed, so the retry posts. */
  async reopen(room, held) {
    this.#windows.delete(room);
    if (held) this.#held.set(room, (this.#held.get(room) ?? 0) + held);
  }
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
  async roomFlag(room, windowSeconds) {
    if ((await this.#cmd('SET', windowKey(room), '1', 'NX', 'EX', windowSeconds)) !== 'OK') {
      await this.#cmd('INCR', heldKey(room));
      await this.#cmd('EXPIRE', heldKey(room), HELD_SECONDS);
      return { post: false };
    }
    const held = Number((await this.#cmd('GETDEL', heldKey(room))) ?? 0);
    return { post: true, held };
  }
  async reopen(room, held) {
    await this.#cmd('DEL', windowKey(room));
    if (held) await this.#cmd('INCRBY', heldKey(room), held);
  }
}

export function store() {
  if (globalThis.moderationAlertsStore) return globalThis.moderationAlertsStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) return (globalThis.moderationAlertsStore = new RedisStore(url, token));
  if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard)');
  return (globalThis.moderationAlertsStore = new MemoryStore());
}
