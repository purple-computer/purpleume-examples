// Counters for the request limits. Two implementations: memory (one process:
// `npm run dev`, `npm start`, Render with one instance) and Upstash Redis
// (Vercel, where every request may run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';

export interface Counter {
  /** Adds one to the counter of `key` in the current window; true while it is at most `max`. */
  hit(key: string, max: number, windowSeconds: number): Promise<boolean>;
}

export class MemoryCounter implements Counter {
  private counts = new Map<string, { n: number; until: number }>();
  constructor(private now: () => number = Date.now) {}

  async hit(key: string, max: number, windowSeconds: number): Promise<boolean> {
    const c = this.counts.get(key);
    if (!c || c.until <= this.now()) {
      this.counts.set(key, { n: 1, until: this.now() + windowSeconds * 1000 });
      return max >= 1;
    }
    c.n++;
    return c.n <= max;
  }
}

export class RedisCounter implements Counter {
  constructor(private redis: Redis) {}

  async hit(key: string, max: number, windowSeconds: number): Promise<boolean> {
    const k = `ai-chat:${key}`;
    const n = await this.redis.incr(k);
    if (n === 1) await this.redis.expire(k, windowSeconds);
    return n <= max;
  }
}

const g = globalThis as typeof globalThis & { aiChatCounter?: Counter };

export function counter(): Counter {
  if (g.aiChatCounter) return g.aiChatCounter;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.aiChatCounter = new RedisCounter(new Redis({ url, token }));
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.aiChatCounter = new MemoryCounter();
  return g.aiChatCounter;
}

/** For the tests. */
export function setCounter(c: Counter): void {
  g.aiChatCounter = c;
}
