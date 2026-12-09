// Where this app keeps its state: the visit counts and the passcode tries.
// Two implementations: memory (one process: `npm run dev`, `npm start`,
// Render with one instance) and Upstash Redis (Vercel, where every request
// may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  /** Sets the key only when it is absent; true when it was set. */
  add(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  /** Adds one to a counter and returns the new value; a new counter expires after `ttlSeconds` when given. */
  incr(key: string, ttlSeconds?: number): Promise<number>;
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
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    // No await between the check and the write: another request cannot slip in.
    const v = this.values.get(key);
    if (v && v.until > this.now()) return false;
    this.values.set(key, { value: structuredClone(value), until: this.now() + ttlSeconds * 1000 });
    return true;
  }
  async incr(key: string, ttlSeconds?: number): Promise<number> {
    const v = this.values.get(key);
    const live = v && v.until > this.now();
    const n = (live ? Number(v.value) : 0) + 1;
    this.values.set(key, { value: n, until: live ? v.until : ttlSeconds ? this.now() + ttlSeconds * 1000 : Infinity });
    return n;
  }
}

export class RedisKv implements Kv {
  private redis: Redis;
  constructor(url: string, token: string, private prefix: string) {
    this.redis = new Redis({ url, token });
  }
  async get<T>(key: string): Promise<T | null> {
    return (await this.redis.get<T>(this.prefix + key)) ?? null;
  }
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(this.prefix + key, value, { nx: true, ex: ttlSeconds })) === 'OK';
  }
  async incr(key: string, ttlSeconds?: number): Promise<number> {
    const n = await this.redis.incr(this.prefix + key);
    if (n === 1 && ttlSeconds) await this.redis.expire(this.prefix + key, ttlSeconds);
    return n;
  }
}

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { boothsKv?: Kv };

export function kv(): Kv {
  if (g.boothsKv) return g.boothsKv;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.boothsKv = new RedisKv(url, token, 'booths:');
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.boothsKv = new MemoryKv();
  return g.boothsKv;
}

/** For the tests. */
export function setKv(store: Kv): void {
  g.boothsKv = store;
}
