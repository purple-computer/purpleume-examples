// Where groups, memberships and the attendance log live. Two implementations:
// memory (one process: `npm run dev`, `npm start`, Render with one instance)
// and Upstash Redis (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  /** Sets the key only when it is absent; true when it was set. */
  add(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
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
  constructor(url: string, token: string, private prefix = 'private-rooms:') {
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
const g = globalThis as typeof globalThis & { privateRoomsKv?: Kv };

export function kv(): Kv {
  if (g.privateRoomsKv) return g.privateRoomsKv;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.privateRoomsKv = new RedisKv(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.privateRoomsKv = new MemoryKv();
  return g.privateRoomsKv;
}

/** For the tests. */
export function setKv(store: Kv): void {
  g.privateRoomsKv = store;
}
