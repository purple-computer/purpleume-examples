// Where this app keeps its state: the questions on stage, the votes, the
// attendance and the passcode tries. Two implementations: memory (one
// process: your computer, Render with one instance) and Upstash Redis
// (Vercel, where each request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './_lib.js';

export class MemoryKv {
  #values = new Map();
  #now;
  constructor(now = Date.now) {
    this.#now = now;
  }
  #live(key) {
    const v = this.#values.get(key);
    if (v && v.until <= this.#now()) this.#values.delete(key);
    return v && v.until > this.#now() ? v : undefined;
  }
  async get(key) {
    const v = this.#live(key);
    return v ? structuredClone(v.value) : null;
  }
  async set(key, value, ttlSeconds) {
    this.#values.set(key, { value: structuredClone(value), until: ttlSeconds ? this.#now() + ttlSeconds * 1000 : Infinity });
  }
  /** Sets the key only when it is absent; true when it was set. */
  async add(key, value, ttlSeconds) {
    // No await between the check and the write: another request cannot slip in.
    if (this.#live(key)) return false;
    this.#values.set(key, { value: structuredClone(value), until: this.#now() + ttlSeconds * 1000 });
    return true;
  }
  /** Adds one to a counter; a new counter expires after `ttlSeconds` when given. */
  async incr(key, ttlSeconds) {
    const v = this.#live(key);
    const n = (v ? Number(v.value) : 0) + 1;
    this.#values.set(key, { value: n, until: v ? v.until : ttlSeconds ? this.#now() + ttlSeconds * 1000 : Infinity });
    return n;
  }
  /** Puts a value first in a list and keeps the newest `max`. */
  async push(key, value, max) {
    const list = (await this.get(key)) ?? [];
    await this.set(key, [value, ...list].slice(0, max));
  }
  async list(key) {
    return (await this.get(key)) ?? [];
  }
}

export class RedisKv {
  #redis;
  #prefix;
  constructor(url, token, prefix) {
    this.#redis = new Redis({ url, token });
    this.#prefix = prefix;
  }
  async get(key) {
    return (await this.#redis.get(this.#prefix + key)) ?? null;
  }
  async set(key, value, ttlSeconds) {
    if (ttlSeconds) await this.#redis.set(this.#prefix + key, value, { ex: ttlSeconds });
    else await this.#redis.set(this.#prefix + key, value);
  }
  async add(key, value, ttlSeconds) {
    return (await this.#redis.set(this.#prefix + key, value, { nx: true, ex: ttlSeconds })) === 'OK';
  }
  async incr(key, ttlSeconds) {
    const n = await this.#redis.incr(this.#prefix + key);
    if (n === 1 && ttlSeconds) await this.#redis.expire(this.#prefix + key, ttlSeconds);
    return n;
  }
  async push(key, value, max) {
    await this.#redis.lpush(this.#prefix + key, value);
    await this.#redis.ltrim(this.#prefix + key, 0, max - 1);
  }
  async list(key) {
    return this.#redis.lrange(this.#prefix + key, 0, -1);
  }
}

let store;
export function kv() {
  if (store) return store;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) store = new RedisKv(url, token, 'webinar-angular:');
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else store = new MemoryKv();
  return store;
}

/** For the tests. */
export function setKv(s) {
  store = s;
}
