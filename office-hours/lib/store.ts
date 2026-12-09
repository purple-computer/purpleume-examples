// Where the queue lives: memory (one process: `npm run dev`, `npm start`,
// Render with one instance) or Upstash Redis (Vercel, where each request may
// run in a new instance).
import { Redis } from '@upstash/redis';

import { ConfigError } from './errors';
import { MemoryStore } from './memory-store';
import type { Store } from './queue';
import { RedisStore } from './redis-store';

// Kept on globalThis so that the development server's reloads keep one store.
const g = globalThis as typeof globalThis & { officeHoursStore?: Store };

export function store(): Store {
  if (g.officeHoursStore) return g.officeHoursStore;
  // The Upstash integration on Vercel sets KV_REST_API_*; a database created
  // on upstash.com gives UPSTASH_REDIS_REST_*. Either works.
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) g.officeHoursStore = new RedisStore(new Redis({ url, token }));
  else if (process.env.VERCEL) throw new ConfigError('Add an Upstash Redis database to the project (Storage in the Vercel dashboard).');
  else g.officeHoursStore = new MemoryStore();
  return g.officeHoursStore;
}

/** For the tests. */
export function setStore(s: Store): void {
  g.officeHoursStore = s;
}
