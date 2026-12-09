import type { Redis } from '@upstash/redis';

import { ENTRY_SECONDS, helpedFrom } from './queue';
import type { Entry, Helped, Store } from './queue';

// Keys, all under "oh:":
//   oh:e:<id>   an entry (JSON), expires after ENTRY_SECONDS
//   oh:line     list of waiting entry ids, first in line first
//   oh:current  id of the student talking to the teacher
//   oh:helped   list of finished conversations (JSON), newest first, 50 kept

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async add(entry: Entry): Promise<void> {
    await this.redis.set(`oh:e:${entry.id}`, entry, { ex: ENTRY_SECONDS });
    await this.redis.rpush('oh:line', entry.id);
  }
  async get(id: string): Promise<Entry | null> {
    return this.redis.get<Entry>(`oh:e:${id}`);
  }
  async position(id: string): Promise<number> {
    const at = await this.redis.lpos('oh:line', id);
    return at === null ? 0 : at + 1;
  }
  async waiting(): Promise<Entry[]> {
    const ids = await this.redis.lrange<string>('oh:line', 0, -1);
    if (ids.length === 0) return [];
    const entries = await this.redis.mget<(Entry | null)[]>(...ids.map((id) => `oh:e:${id}`));
    return entries.filter((e): e is Entry => e !== null);
  }
  async remove(id: string): Promise<void> {
    await this.redis.lrem('oh:line', 0, id);
    if ((await this.redis.get<string>('oh:current')) !== id) await this.redis.del(`oh:e:${id}`);
  }
  async callNext(room: string, now: number): Promise<Entry | null> {
    // LPOP takes each id once, also with two teacher tabs. Entries that
    // expired meanwhile are skipped.
    for (;;) {
      const id = await this.redis.lpop<string>('oh:line');
      if (id === null) return null;
      const entry = await this.get(id);
      if (!entry) continue;
      const called: Entry = { ...entry, status: 'called', room, calledAt: now };
      await this.redis.set(`oh:e:${id}`, called, { ex: ENTRY_SECONDS });
      await this.redis.set('oh:current', id, { ex: ENTRY_SECONDS });
      return called;
    }
  }
  async current(): Promise<Entry | null> {
    const id = await this.redis.get<string>('oh:current');
    return id ? this.get(id) : null;
  }
  async finishCurrent(now: number): Promise<Entry | null> {
    const id = await this.redis.getdel<string>('oh:current');
    if (!id) return null;
    const entry = await this.get(id);
    await this.redis.del(`oh:e:${id}`);
    if (!entry) return null;
    await this.redis.lpush('oh:helped', helpedFrom(entry, now));
    await this.redis.ltrim('oh:helped', 0, 49);
    return entry;
  }
  async helped(): Promise<Helped[]> {
    return this.redis.lrange<Helped>('oh:helped', 0, -1);
  }
}
