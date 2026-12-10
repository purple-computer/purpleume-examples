// Where the server keeps the tickets and the queue. Two implementations:
// memory (one process: your computer, or one container on Railway) and
// Upstash Redis (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './http.mjs';

export class MemoryKv {
  #values = new Map();
  async get(key) {
    return this.#values.has(key) ? structuredClone(this.#values.get(key)) : null;
  }
  async set(key, value) {
    this.#values.set(key, structuredClone(value));
  }
  /** Sets the key only when it is absent (a short lock); true when it was set. */
  async add(key, value, ttlSeconds) {
    const until = this.#values.get(`${key}:until`);
    if (this.#values.has(key) && until > Date.now()) return false;
    this.#values.set(key, value);
    this.#values.set(`${key}:until`, Date.now() + ttlSeconds * 1000);
    return true;
  }
  async del(key) {
    this.#values.delete(key);
  }
  async append(key, value) {
    this.#values.set(key, [...(this.#values.get(key) ?? []), value]);
  }
  async remove(key, value) {
    this.#values.set(key, (this.#values.get(key) ?? []).filter((v) => v !== value));
  }
  async list(key) {
    return [...(this.#values.get(key) ?? [])];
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
  async set(key, value) {
    await this.redis.set(this.prefix + key, value);
  }
  async add(key, value, ttlSeconds) {
    return (await this.redis.set(this.prefix + key, value, { nx: true, ex: ttlSeconds })) === 'OK';
  }
  async del(key) {
    await this.redis.del(this.prefix + key);
  }
  async append(key, value) {
    await this.redis.rpush(this.prefix + key, value);
  }
  async remove(key, value) {
    await this.redis.lrem(this.prefix + key, 0, value);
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
  if (url && token) store = new RedisKv(url, token, 'fan-meeting-flutter:');
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else store = new MemoryKv();
  return store;
}

/** For the tests. */
export function setKv(s) {
  store = s;
}

/**
 * Runs `fn` while holding a short lock, so that two polls arriving together
 * do not both move the event on. The lock expires by itself after a few
 * seconds if a request dies holding it.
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
