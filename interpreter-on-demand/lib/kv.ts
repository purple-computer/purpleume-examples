// Where the state lives: the calls, the interpreters and the requests. Two
// implementations: memory (one process: `npm run dev`, `npm start`, Render with
// one instance) and Upstash Redis (Vercel, where every request may run in a new
// instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';

export interface Kv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  /** Adds a value at the end of a list. */
  append(key: string, value: string): Promise<void>;
  /** Removes every copy of a value from a list. */
  remove(key: string, value: string): Promise<void>;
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
  async del(key: string): Promise<void> {
    this.values.delete(key);
  }
  async append(key: string, value: string): Promise<void> {
    this.values.set(key, [...(await this.list(key)), value]);
  }
  async remove(key: string, value: string): Promise<void> {
    this.values.set(key, (await this.list(key)).filter((v) => v !== value));
  }
  async list(key: string): Promise<string[]> {
    return (await this.get<string[]>(key)) ?? [];
  }
}

export class RedisKv implements Kv {
  private redis: Redis;
  constructor(url: string, token: string, private prefix = 'interpreter-on-demand:') {
    this.redis = new Redis({ url, token });
  }
  async get<T>(key: string): Promise<T | null> {
    return (await this.redis.get<T>(this.prefix + key)) ?? null;
  }
  async set(key: string, value: unknown): Promise<void> {
    await this.redis.set(this.prefix + key, value, { ex: 7 * 24 * 3600 });
  }
  async del(key: string): Promise<void> {
    await this.redis.del(this.prefix + key);
  }
  async append(key: string, value: string): Promise<void> {
    await this.redis.rpush(this.prefix + key, value);
  }
  async remove(key: string, value: string): Promise<void> {
    await this.redis.lrem(this.prefix + key, 0, value);
  }
  async list(key: string): Promise<string[]> {
    return this.redis.lrange<string>(this.prefix + key, 0, -1);
  }
}

// The Upstash integration on Vercel sets KV_REST_API_*; a database created on
// upstash.com gives UPSTASH_REDIS_REST_*. Either works.
const g = globalThis as typeof globalThis & { interpreterKv?: Kv };

export function kv(): Kv {
  if (g.interpreterKv) return g.interpreterKv;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.interpreterKv = new RedisKv(url, token);
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.interpreterKv = new MemoryKv();
  return g.interpreterKv;
}

/** For the tests. */
export function setKv(store: Kv): void {
  g.interpreterKv = store;
}
