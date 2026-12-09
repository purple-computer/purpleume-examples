// Where this app keeps its state. Two implementations: memory (one process:
// `npm run dev`, the Node.js server, Render with one instance) and Upstash
// Redis (Vercel, where every request may run in a new instance).
import type { Redis } from '@upstash/redis';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  /** Sets a value, for `ttlSeconds` when given. */
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  /** Sets the key only when it is absent; true when it was set. */
  add(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Adds one to a counter and returns the new value; a new counter expires after `ttlSeconds` when given. */
  incr(key: string, ttlSeconds?: number): Promise<number>;
  /** Puts a value first in a list and keeps the newest `max`. */
  push(key: string, value: unknown, max: number): Promise<void>;
  list<T>(key: string): Promise<T[]>;
}

export class MemoryKv implements Kv {
  private values = new Map<string, { value: unknown; until: number }>();
  constructor(private now: () => number = Date.now) {}

  async get<T>(key: string): Promise<T | null> {
    const v = this.values.get(key);
    if (!v) return null;
    if (v.until <= this.now()) {
      this.values.delete(key);
      return null;
    }
    return structuredClone(v.value) as T;
  }
  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    this.values.set(key, { value: structuredClone(value), until: ttlSeconds ? this.now() + ttlSeconds * 1000 : Infinity });
  }
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    // No await between the check and the write: another request cannot slip in.
    const v = this.values.get(key);
    if (v && v.until > this.now()) return false;
    this.values.set(key, { value: structuredClone(value), until: this.now() + ttlSeconds * 1000 });
    return true;
  }
  async del(key: string): Promise<void> {
    this.values.delete(key);
  }
  async incr(key: string, ttlSeconds?: number): Promise<number> {
    const v = this.values.get(key);
    const live = v !== undefined && v.until > this.now();
    const n = (live ? Number(v.value) : 0) + 1;
    this.values.set(key, { value: n, until: live ? v.until : ttlSeconds ? this.now() + ttlSeconds * 1000 : Infinity });
    return n;
  }
  async push(key: string, value: unknown, max: number): Promise<void> {
    const list = (await this.get<unknown[]>(key)) ?? [];
    await this.set(key, [value, ...list].slice(0, max));
  }
  async list<T>(key: string): Promise<T[]> {
    return (await this.get<T[]>(key)) ?? [];
  }
}

export class RedisKv implements Kv {
  constructor(private redis: Redis, private prefix: string) {}

  async get<T>(key: string): Promise<T | null> {
    return (await this.redis.get<T>(this.prefix + key)) ?? null;
  }
  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds) await this.redis.set(this.prefix + key, value, { ex: ttlSeconds });
    else await this.redis.set(this.prefix + key, value);
  }
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(this.prefix + key, value, { nx: true, ex: ttlSeconds })) === 'OK';
  }
  async del(key: string): Promise<void> {
    await this.redis.del(this.prefix + key);
  }
  async incr(key: string, ttlSeconds?: number): Promise<number> {
    const n = await this.redis.incr(this.prefix + key);
    if (n === 1 && ttlSeconds) await this.redis.expire(this.prefix + key, ttlSeconds);
    return n;
  }
  async push(key: string, value: unknown, max: number): Promise<void> {
    await this.redis.lpush(this.prefix + key, value);
    await this.redis.ltrim(this.prefix + key, 0, max - 1);
  }
  async list<T>(key: string): Promise<T[]> {
    return this.redis.lrange<T>(this.prefix + key, 0, -1);
  }
}

/**
 * Runs `fn` while holding a short lock, so that two requests that count at the
 * same moment do not both read the same state. The lock expires by itself
 * after five seconds if a request dies while holding it; after five seconds of
 * waiting, the request gives up.
 */
export async function withLock<T>(store: Kv, name: string, fn: () => Promise<T>): Promise<T> {
  const key = `lock:${name}`;
  for (let i = 0; i < 100; i++) {
    if (await store.add(key, 1, 5)) {
      try {
        return await fn();
      } finally {
        await store.del(key);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('busy, try again');
}
