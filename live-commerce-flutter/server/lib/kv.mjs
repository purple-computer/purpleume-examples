// Where the server keeps the show's state. Two implementations: memory (one
// process: your computer, or one container on Railway) and Upstash Redis
// (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './http.mjs';

export class MemoryKv {
  #values = new Map();
  constructor(now = Date.now) {
    this.now = now;
  }
  #live(key) {
    const v = this.#values.get(key);
    if (v && v.until <= this.now()) this.#values.delete(key);
    return this.#values.get(key);
  }
  async get(key) {
    const v = this.#live(key);
    return v ? structuredClone(v.value) : null;
  }
  async set(key, value, ttlSeconds) {
    this.#values.set(key, { value: structuredClone(value), until: ttlSeconds ? this.now() + ttlSeconds * 1000 : Infinity });
  }
  /** Sets the key only when it is absent; true when it was set. */
  async add(key, value, ttlSeconds) {
    if (this.#live(key)) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }
  async del(key) {
    this.#values.delete(key);
  }
  /** Adds one and returns the new value; a new counter expires after `ttlSeconds` when given. */
  async incr(key, ttlSeconds) {
    const v = this.#live(key);
    const n = (v ? Number(v.value) : 0) + 1;
    this.#values.set(key, { value: n, until: v ? v.until : ttlSeconds ? this.now() + ttlSeconds * 1000 : Infinity });
    return n;
  }
  /** Appends to a list and keeps the newest `max`. */
  async push(key, value, max) {
    const list = (await this.get(key)) ?? [];
    await this.set(key, [...list, value].slice(-max));
  }
  async list(key) {
    return (await this.get(key)) ?? [];
  }
}

export class RedisKv {
  constructor(url, token, prefix) {
    this.redis = new Redis({ url, token });
    this.prefix = prefix;
  }
  async get(key) {
    return (await this.redis.get(this.prefix + key)) ?? null;
  }
  async set(key, value, ttlSeconds) {
    if (ttlSeconds) await this.redis.set(this.prefix + key, value, { ex: ttlSeconds });
    else await this.redis.set(this.prefix + key, value);
  }
  async add(key, value, ttlSeconds) {
    return (await this.redis.set(this.prefix + key, value, { nx: true, ex: ttlSeconds })) === 'OK';
  }
  async del(key) {
    await this.redis.del(this.prefix + key);
  }
  async incr(key, ttlSeconds) {
    const n = await this.redis.incr(this.prefix + key);
    if (n === 1 && ttlSeconds) await this.redis.expire(this.prefix + key, ttlSeconds);
    return n;
  }
  async push(key, value, max) {
    await this.redis.rpush(this.prefix + key, value);
    await this.redis.ltrim(this.prefix + key, -max, -1);
  }
  async list(key) {
    return this.redis.lrange(this.prefix + key, 0, -1);
  }
}

let store;

export function kv() {
  if (store) return store;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) store = new RedisKv(url, token, 'live-commerce-flutter:');
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else store = new MemoryKv();
  return store;
}

/** For the tests. */
export function setKv(s) {
  store = s;
}

/**
 * Runs `fn` while holding a short lock, so that two buyers of the last item
 * do not both get it. The lock expires by itself if a request dies holding it.
 */
export async function withLock(s, name, fn) {
  const key = `lock:${name}`;
  for (let i = 0; i < 100; i++) {
    if (await s.add(key, 1, 5)) {
      try {
        return await fn();
      } finally {
        await s.del(key);
      }
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('busy, try again');
}
