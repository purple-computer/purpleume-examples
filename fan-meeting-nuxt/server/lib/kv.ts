// Where the event's state lives: the tickets, the queue and the turn. Two
// implementations: memory (one server process: `npm run dev`, or the Node.js
// server in the Docker image) and Upstash Redis (Vercel, where every request
// may run in a new instance).
import type { Redis } from '@upstash/redis';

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

/** The store in this process's memory: lost on restart, not shared between processes. */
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

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisKv implements Kv {
  constructor(
    private redis: Redis,
    private prefix = 'fan-meeting:',
  ) {}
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
