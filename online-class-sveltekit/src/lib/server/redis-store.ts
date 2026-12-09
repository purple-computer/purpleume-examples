import { Redis } from '@upstash/redis';

import { CLASS_SECONDS } from './store.ts';
import type { ClassInfo, Session, Store } from './store.ts';

// Keys, all under "oc:", all expiring after CLASS_SECONDS:
//   oc:c:<code>   the class (JSON)
//   oc:s:<id>     a session cookie's session (JSON)
//   oc:m:<code>   set: student identities of the class
//   oc:a:<code>   set: student identities allowed to speak
//   oc:h:<key>    a rate-limit counter (its own window)

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  async createClass(code: string, info: ClassInfo): Promise<boolean> {
    const ok = await this.redis.set(`oc:c:${code}`, info, { nx: true, ex: CLASS_SECONDS });
    if (ok === null) return false;
    // A code used before keeps nothing of the old class.
    await this.redis.del(`oc:m:${code}`, `oc:a:${code}`);
    return true;
  }

  async getClass(code: string): Promise<ClassInfo | null> {
    return this.redis.get<ClassInfo>(`oc:c:${code}`);
  }

  async endClass(code: string): Promise<void> {
    await this.redis.del(`oc:c:${code}`, `oc:m:${code}`, `oc:a:${code}`);
  }

  async setSession(id: string, session: Session): Promise<void> {
    await this.redis.set(`oc:s:${id}`, session, { ex: CLASS_SECONDS });
  }

  async getSession(id: string): Promise<Session | null> {
    return this.redis.get<Session>(`oc:s:${id}`);
  }

  async deleteSession(id: string): Promise<void> {
    await this.redis.del(`oc:s:${id}`);
  }

  async addStudent(code: string, identity: string): Promise<void> {
    await this.redis.sadd(`oc:m:${code}`, identity);
    await this.redis.expire(`oc:m:${code}`, CLASS_SECONDS);
  }

  async isStudent(code: string, identity: string): Promise<boolean> {
    return (await this.redis.sismember(`oc:m:${code}`, identity)) === 1;
  }

  async setAllowed(code: string, identity: string, allowed: boolean): Promise<void> {
    if (allowed) {
      await this.redis.sadd(`oc:a:${code}`, identity);
      await this.redis.expire(`oc:a:${code}`, CLASS_SECONDS);
    } else {
      await this.redis.srem(`oc:a:${code}`, identity);
    }
  }

  async isAllowed(code: string, identity: string): Promise<boolean> {
    return (await this.redis.sismember(`oc:a:${code}`, identity)) === 1;
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`oc:h:${key}`], [String(windowSeconds)]);
    return n <= limit;
  }
}
