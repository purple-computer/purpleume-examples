// Where invites and their guest counts live. Two implementations:
// memory (one process: `npm run dev`, `npm start`, Render with one instance)
// and Upstash Redis (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Sets the key only when it is absent; true when it was set. */
  add(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  /** Adds 1 to a counter and returns the new value, in one step. */
  incr(key: string): Promise<number>;
  /** Puts a value first in a list and keeps the newest `max`. */
  push(key: string, value: unknown, max: number): Promise<void>;
  list<T>(key: string): Promise<T[]>;
}

export class MemoryKv implements Kv {
  private values = new Map<string, { value: unknown; until: number }>();
  constructor(private now: () => number = Date.now) {}

  async get<T>(key: string): Promise<T | null> {
    const v = this.values.get(key);
    if (!v || v.until <= this.now()) return null;
    return structuredClone(v.value) as T;
  }
  async set(key: string, value: unknown): Promise<void> {
    this.values.set(key, { value: structuredClone(value), until: Infinity });
  }
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    if ((await this.get(key)) !== null) return false;
    this.values.set(key, { value, until: this.now() + ttlSeconds * 1000 });
    return true;
  }
  async incr(key: string): Promise<number> {
    const n = ((await this.get<number>(key)) ?? 0) + 1;
    await this.set(key, n);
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
  private redis: Redis;
  constructor(url: string, token: string, private prefix = 'invite-links:') {
    this.redis = new Redis({ url, token });
  }
  async get<T>(key: string): Promise<T | null> {
    return (await this.redis.get<T>(this.prefix + key)) ?? null;
  }
  async set(key: string, value: unknown): Promise<void> {
    await this.redis.set(this.prefix + key, value);
  }
  async add(key: string, value: unknown, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(this.prefix + key, value, { nx: true, ex: ttlSeconds })) === 'OK';
  }
  async incr(key: string): Promise<number> {
    return this.redis.incr(this.prefix + key);
  }
  async push(key: string, value: unknown, max: number): Promise<void> {
    await this.redis.lpush(this.prefix + key, value);
    await this.redis.ltrim(this.prefix + key, 0, max - 1);
  }
  async list<T>(key: string): Promise<T[]> {
    return this.redis.lrange<T>(this.prefix + key, 0, -1);
  }
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const g = globalThis as typeof globalThis & { inviteLinksKv?: Kv };

export function kv(): Kv {
  if (g.inviteLinksKv) return g.inviteLinksKv;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.inviteLinksKv = new RedisKv(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.inviteLinksKv = new MemoryKv();
  return g.inviteLinksKv;
}

/** For the tests. */
export function setKv(store: Kv): void {
  g.inviteLinksKv = store;
}
