// Where the ringing state lives: whether the kiosk was seen lately, the call
// that is ringing, and the call that was answered. Two implementations:
// memory (one process: `npm run dev`, `npm start`, Render with one instance)
// and Upstash Redis (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './_lib.js';

export class MemoryStore {
  #values = new Map();
  #live(key) {
    const v = this.#values.get(key);
    if (v && v.until <= Date.now()) this.#values.delete(key);
    return this.#values.get(key);
  }
  async get(key) {
    const v = this.#live(key);
    return v ? structuredClone(v.value) : null;
  }
  async set(key, value, seconds) {
    this.#values.set(key, { value: structuredClone(value), until: Date.now() + seconds * 1000 });
  }
  /** Sets the key only when it is absent; true when it was set. */
  async add(key, value, seconds) {
    // No await between the check and the write: another request cannot slip in.
    if (this.#live(key)) return false;
    this.#values.set(key, { value: structuredClone(value), until: Date.now() + seconds * 1000 });
    return true;
  }
  async del(key) {
    this.#values.delete(key);
  }
  /** Adds one to a counter that expires `seconds` after its first count. */
  async incr(key, seconds) {
    const v = this.#live(key);
    const n = (v ? v.value : 0) + 1;
    this.#values.set(key, { value: n, until: v ? v.until : Date.now() + seconds * 1000 });
    return n;
  }
}

export class RedisStore {
  #redis;
  constructor(url, token) {
    this.#redis = new Redis({ url, token });
  }
  async get(key) {
    return (await this.#redis.get(`kiosk:${key}`)) ?? null;
  }
  async set(key, value, seconds) {
    await this.#redis.set(`kiosk:${key}`, value, { ex: seconds });
  }
  async add(key, value, seconds) {
    return (await this.#redis.set(`kiosk:${key}`, value, { nx: true, ex: seconds })) === 'OK';
  }
  async del(key) {
    await this.#redis.del(`kiosk:${key}`);
  }
  async incr(key, seconds) {
    const n = await this.#redis.incr(`kiosk:${key}`);
    if (n === 1) await this.#redis.expire(`kiosk:${key}`, seconds);
    return n;
  }
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis;

export function store() {
  if (g.kioskStore) return g.kioskStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.kioskStore = new RedisStore(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.kioskStore = new MemoryStore();
  return g.kioskStore;
}

/** For the tests. */
export function setStore(s) {
  g.kioskStore = s;
}
