// The few Redis commands RedisStore uses, in memory, so that its logic runs in
// the tests without an Upstash database. Values are stored as Upstash stores
// them: JSON for objects.
import type { Redis } from '@upstash/redis';

export function fakeRedis(): Redis {
  const kv = new Map<string, string>();
  const lists = new Map<string, string[]>();
  const enc = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
  const dec = (v: string | undefined) => {
    if (v === undefined) return null;
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  };
  const list = (k: string) => (lists.has(k) ? lists.get(k)! : (lists.set(k, []), lists.get(k)!));
  const fake = {
    async set(k: string, v: unknown) {
      kv.set(k, enc(v));
      return 'OK';
    },
    async get(k: string) {
      return dec(kv.get(k));
    },
    async getdel(k: string) {
      const v = dec(kv.get(k));
      kv.delete(k);
      return v;
    },
    async mget(...keys: string[]) {
      return keys.map((k) => dec(kv.get(k)));
    },
    async del(...keys: string[]) {
      for (const k of keys) kv.delete(k), lists.delete(k);
      return keys.length;
    },
    async rpush(k: string, ...v: unknown[]) {
      return list(k).push(...v.map(enc));
    },
    async lpush(k: string, ...v: unknown[]) {
      list(k).unshift(...v.map(enc).reverse());
      return list(k).length;
    },
    async lpop(k: string) {
      return dec(list(k).shift());
    },
    async lpos(k: string, v: string) {
      const at = list(k).indexOf(v);
      return at < 0 ? null : at;
    },
    async lrange(k: string, start: number, stop: number) {
      const l = list(k);
      return l.slice(start, stop < 0 ? l.length + stop + 1 : stop + 1).map(dec);
    },
    async lrem(k: string, _count: number, v: string) {
      const before = list(k).length;
      lists.set(k, list(k).filter((x) => x !== v));
      return before - list(k).length;
    },
    async ltrim(k: string, start: number, stop: number) {
      lists.set(k, list(k).slice(start, stop + 1));
      return 'OK';
    },
  };
  return fake as unknown as Redis;
}
