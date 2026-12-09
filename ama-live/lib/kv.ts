// Where the questions and votes live. Two implementations: memory (one
// process: `npm run dev`, `npm start`, Render with one instance) and Upstash
// Redis (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Sets the key only when it is absent; true when it was set. */
  add(key: string, value: unknown): Promise<boolean>;
  /** Adds `by` to a counter and returns the new value, in one step. */
  incr(key: string, by?: number): Promise<number>;
  /** Adds a value at the end of a list. */
  append(key: string, value: string): Promise<void>;
  list(key: string): Promise<string[]>;
}

export class MemoryKv implements Kv {
  private values = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    const v = this.values.get(key);
    return v === undefined ? null : (structuredClone(v) as T);
  }
  async set(key: string, value: unknown): Promise<void> {
    this.values.set(key, structuredClone(value));
  }
  async add(key: string, value: unknown): Promise<boolean> {
    if (this.values.has(key)) return false;
    this.values.set(key, value);
    return true;
  }
  async incr(key: string, by = 1): Promise<number> {
    const n = ((await this.get<number>(key)) ?? 0) + by;
    this.values.set(key, n);
    return n;
  }
  async append(key: string, value: string): Promise<void> {
    this.values.set(key, [...(await this.list(key)), value]);
  }
  async list(key: string): Promise<string[]> {
    return (await this.get<string[]>(key)) ?? [];
  }
}

const DAY = 24 * 3600;

export class RedisKv implements Kv {
  private redis: Redis;
  constructor(url: string, token: string, private prefix = 'ama-live:') {
    this.redis = new Redis({ url, token });
  }
  async get<T>(key: string): Promise<T | null> {
    return (await this.redis.get<T>(this.prefix + key)) ?? null;
  }
  async set(key: string, value: unknown): Promise<void> {
    await this.redis.set(this.prefix + key, value, { ex: 7 * DAY });
  }
  async add(key: string, value: unknown): Promise<boolean> {
    return (await this.redis.set(this.prefix + key, value, { nx: true, ex: 7 * DAY })) === 'OK';
  }
  async incr(key: string, by = 1): Promise<number> {
    return this.redis.incrby(this.prefix + key, by);
  }
  async append(key: string, value: string): Promise<void> {
    await this.redis.rpush(this.prefix + key, value);
  }
  async list(key: string): Promise<string[]> {
    return this.redis.lrange<string>(this.prefix + key, 0, -1);
  }
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const g = globalThis as typeof globalThis & { amaLiveKv?: Kv };

export function kv(): Kv {
  if (g.amaLiveKv) return g.amaLiveKv;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.amaLiveKv = new RedisKv(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.amaLiveKv = new MemoryKv();
  return g.amaLiveKv;
}

/** For the tests. */
export function setKv(store: Kv): void {
  g.amaLiveKv = store;
}
