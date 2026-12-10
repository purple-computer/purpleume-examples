// Where the app's state lives. Two implementations: memory (one process:
// `npm run dev`, `npm start`, Render with one instance) and Upstash Redis
// (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors.js';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  /** Sets a value; with `ttlSeconds` it is forgotten after that long. */
  set(key: string, value: unknown, ttlSeconds?: number): Promise<void>;
  /** Sets the key only when it is absent; true when it was set. */
  add(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<void>;
}

export class MemoryKv implements Kv {
  private values = new Map<string, { value: unknown; until: number }>();
  constructor(private now: () => number = Date.now) {}

  async get<T>(key: string): Promise<T | null> {
    const v = this.values.get(key);
    if (!v || v.until <= this.now()) return null;
    return structuredClone(v.value) as T;
  }
  async set(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
    this.values.set(key, { value: structuredClone(value), until: ttlSeconds ? this.now() + ttlSeconds * 1000 : Infinity });
  }
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    if ((await this.get(key)) !== null) return false;
    await this.set(key, value, ttlSeconds);
    return true;
  }
  async del(key: string): Promise<void> {
    this.values.delete(key);
  }
}

export class RedisKv implements Kv {
  private redis: Redis;
  constructor(url: string, token: string, private prefix = 'telehealth-jetpack-compose:') {
    this.redis = new Redis({ url, token });
  }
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
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const g = globalThis as typeof globalThis & { appKv?: Kv };

export function kv(): Kv {
  if (g.appKv) return g.appKv;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.appKv = new RedisKv(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.appKv = new MemoryKv();
  return g.appKv;
}

/** For the tests. */
export function setKv(store: Kv): void {
  g.appKv = store;
}
