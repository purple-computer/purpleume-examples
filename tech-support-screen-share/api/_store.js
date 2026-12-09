// Where the support codes, the ticket notes and the webhook ids live. Two
// implementations with the same methods: memory (one process: your computer,
// Render, Docker) and Upstash Redis (Vercel, where each request may run in a
// new instance). Vercel does not turn files whose name starts with "_" into
// functions.
import { Redis } from '@upstash/redis';

/** How long a code can be typed in. */
export const CODE_SECONDS = 600;
/** How long ticket notes and webhook ids are kept here; your help desk keeps them for good. */
export const KEEP_SECONDS = 7 * 24 * 3600;
const NOTES_MAX = 50;

/** One process: a Map with expiry times. */
export class MemoryStore {
  #codes = new Map();
  #notes = new Map();
  #seen = new Map();

  #sweep(now) {
    for (const [k, v] of this.#codes) if (v.until <= now) this.#codes.delete(k);
    for (const [k, until] of this.#seen) if (until <= now) this.#seen.delete(k);
  }

  /** Stores the session under the code unless the code is taken. */
  async putCode(code, session, now = Date.now()) {
    this.#sweep(now);
    if (this.#codes.has(code)) return false;
    this.#codes.set(code, { session, until: now + CODE_SECONDS * 1000 });
    return true;
  }

  /** The session of the code, once: the code is gone afterwards. */
  async claimCode(code, now = Date.now()) {
    const c = this.#codes.get(code);
    this.#codes.delete(code);
    return c && c.until > now ? c.session : null;
  }

  async addNote(ticket, note) {
    const list = this.#notes.get(ticket) ?? [];
    list.unshift(note);
    this.#notes.set(ticket, list.slice(0, NOTES_MAX));
  }

  async notes(ticket) {
    return this.#notes.get(ticket) ?? [];
  }

  /** True the first time an id is seen. */
  async firstTime(id, now = Date.now()) {
    this.#sweep(now);
    if (this.#seen.has(id)) return false;
    this.#seen.set(id, now + KEEP_SECONDS * 1000);
    return true;
  }
}

/** Upstash Redis, shared by every instance. Keys start with "ts:". */
export class RedisStore {
  /** @param {import('@upstash/redis').Redis} redis */
  constructor(redis) {
    this.redis = redis;
  }

  async putCode(code, session) {
    return (await this.redis.set(`ts:c:${code}`, JSON.stringify(session), { nx: true, ex: CODE_SECONDS })) === 'OK';
  }

  async claimCode(code) {
    // GETDEL: two people typing the same code at once cannot both get it.
    const raw = await this.redis.getdel(`ts:c:${code}`);
    return raw ? JSON.parse(raw) : null;
  }

  async addNote(ticket, note) {
    const key = `ts:n:${ticket}`;
    const p = this.redis.multi();
    p.lpush(key, JSON.stringify(note));
    p.ltrim(key, 0, NOTES_MAX - 1);
    p.expire(key, KEEP_SECONDS);
    await p.exec();
  }

  async notes(ticket) {
    return (await this.redis.lrange(`ts:n:${ticket}`, 0, NOTES_MAX - 1)).map((s) => JSON.parse(s));
  }

  async firstTime(id) {
    return (await this.redis.set(`ts:w:${id}`, '1', { nx: true, ex: KEEP_SECONDS })) === 'OK';
  }
}

const g = globalThis;

/** The store: Upstash Redis when its variables are set, else memory (not on Vercel). */
export function store() {
  if (g.techSupportStore) return g.techSupportStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) {
    g.techSupportStore = new RedisStore(new Redis({ url, token, automaticDeserialization: false }));
  } else if (process.env.VERCEL) {
    // Each request can run in a different instance on Vercel: a code kept in
    // memory would not be found by the customer's request.
    throw new Error('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  } else {
    g.techSupportStore = new MemoryStore();
  }
  return g.techSupportStore;
}

/** For the tests. */
export function useStore(s) {
  g.techSupportStore = s;
}
