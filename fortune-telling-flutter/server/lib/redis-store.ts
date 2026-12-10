import { Redis } from '@upstash/redis';

import type { EndReason, Presence } from './billing.js';
import type { AuthorizeResult, Reading, ReadingStatus, Store } from './store.js';

// Keys, all under "ftf:":
//   ftf:r:<id>     hash: a reading (the fields of the Reading type)
//   ftf:p:<id>     hash: the reading's presence, "<sid>|<field>" -> value
//   ftf:recent     sorted set of reading ids, by creation time
//   ftf:active     set of reading ids that are authorized or settling
//   ftf:reader     until when the reader is available (milliseconds)
//   ftf:k:<key>    a remembered key (a processed webhook event)
//   ftf:h:<key>    a rate-limit counter

/** Readings and their presence are kept for 60 days, then expire. */
const KEEP_SECONDS = 60 * 24 * 3600;

// Every change of status is one script: Redis runs a script without
// interleaving other commands, so two instances never both settle a reading.

const AUTHORIZE = `
local r = 'ftf:r:' .. ARGV[1]
local st = redis.call('HGET', r, 'status')
if not st then return 'missing' end
if st ~= 'pending' then
  if redis.call('HGET', r, 'paymentIntentId') == ARGV[2] then return 'already' end
  return 'missing'
end
redis.call('HSET', r, 'status', 'authorized', 'paymentIntentId', ARGV[2], 'authorizedAt', ARGV[3])
redis.call('SADD', 'ftf:active', ARGV[1])
return 'authorized'
`;

const EXPIRE = `
local r = 'ftf:r:' .. ARGV[1]
if redis.call('HGET', r, 'status') == 'pending' and redis.call('HGET', r, 'checkoutSessionId') == ARGV[2] then
  redis.call('HSET', r, 'status', 'expired')
end
return 1
`;

const END = `
local r = 'ftf:r:' .. ARGV[1]
if redis.call('HGET', r, 'status') ~= 'authorized' or redis.call('HGET', r, 'endedAt') ~= '' then return 0 end
redis.call('HSET', r, 'endedAt', ARGV[3], 'endReason', ARGV[2])
return 1
`;

const CLAIM = `
local r = 'ftf:r:' .. ARGV[1]
if redis.call('HGET', r, 'status') ~= 'authorized' or redis.call('HGET', r, 'endedAt') == '' then return 0 end
redis.call('HSET', r, 'status', 'settling')
if redis.call('HGET', r, 'billedMinutes') == '' then redis.call('HSET', r, 'billedMinutes', ARGV[2]) end
return 1
`;

const SETTLED = `
local r = 'ftf:r:' .. ARGV[1]
if redis.call('HGET', r, 'status') ~= 'settling' then return 0 end
redis.call('HSET', r, 'status', ARGV[2], 'amount', ARGV[3])
redis.call('SREM', 'ftf:active', ARGV[1])
return 1
`;

const SETTLE_FAILED = `
local r = 'ftf:r:' .. ARGV[1]
if redis.call('HGET', r, 'status') == 'settling' then redis.call('HSET', r, 'status', 'authorized') end
return 1
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/**
 * HGETALL without automatic deserialization answers a flat list
 * [field, value, field, value, ...], or an empty list for a missing key.
 */
function record(raw: unknown): Record<string, string> | null {
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    const out: Record<string, string> = {};
    for (let i = 0; i + 1 < raw.length; i += 2) out[String(raw[i])] = String(raw[i + 1]);
    return out;
  }
  if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]));
  return null;
}

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  private redis: Redis;

  constructor(url: string, token: string) {
    // Values stay strings: a client named "123" must not turn into a number.
    this.redis = new Redis({ url, token, automaticDeserialization: false });
  }

  async create(reading: Reading): Promise<void> {
    await this.redis.hset(`ftf:r:${reading.id}`, toHash(reading));
    await this.redis.expire(`ftf:r:${reading.id}`, KEEP_SECONDS);
    await this.redis.zadd('ftf:recent', { score: reading.createdAt, member: reading.id });
    await this.redis.zremrangebyscore('ftf:recent', '-inf', Date.now() - KEEP_SECONDS * 1000);
  }

  async setCheckout(id: string, sessionId: string, url: string): Promise<void> {
    await this.redis.hset(`ftf:r:${id}`, { checkoutSessionId: sessionId, checkoutUrl: url });
  }

  async reading(id: string): Promise<Reading | null> {
    const [r] = await this.byId([id]);
    return r ?? null;
  }

  async recent(limit: number): Promise<Reading[]> {
    const ids = await this.redis.zrange<string[]>('ftf:recent', 0, limit - 1, { rev: true });
    return this.byId(ids);
  }

  async active(): Promise<Reading[]> {
    const ids = await this.redis.smembers<string[]>('ftf:active');
    const found = await this.byId(ids);
    // Readings that expired out of Redis meanwhile are dropped from the set.
    const have = new Set(found.map((r) => r.id));
    const gone = ids.filter((id) => !have.has(id));
    if (gone.length) await this.redis.srem('ftf:active', ...(gone as [string, ...string[]]));
    return found.filter((r) => r.status === 'authorized' || r.status === 'settling');
  }

  async authorize(id: string, paymentIntentId: string, now: number): Promise<AuthorizeResult> {
    return this.redis.eval<string[], AuthorizeResult>(AUTHORIZE, [], [id, paymentIntentId, String(now)]);
  }

  async expire(id: string, sessionId: string): Promise<void> {
    await this.redis.eval(EXPIRE, [], [id, sessionId]);
  }

  async end(id: string, reason: EndReason, now: number): Promise<boolean> {
    return Number(await this.redis.eval(END, [], [id, reason, String(now)])) === 1;
  }

  async claimSettle(id: string, minutes: number): Promise<Reading | null> {
    const ok = Number(await this.redis.eval(CLAIM, [], [id, String(minutes)])) === 1;
    return ok ? this.reading(id) : null;
  }

  async settled(id: string, status: 'charged' | 'released', amount: number): Promise<void> {
    await this.redis.eval(SETTLED, [], [id, status, String(amount)]);
  }

  async settleFailed(id: string): Promise<void> {
    await this.redis.eval(SETTLE_FAILED, [], [id]);
  }

  async addPresence(readingId: string, update: Presence): Promise<void> {
    // One field per value: a joined and a left event of the same connection
    // write different fields, so neither overwrites the other.
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(update)) if (k !== 'sid' && v !== undefined) fields[`${update.sid}|${k}`] = String(v);
    await this.redis.hset(`ftf:p:${readingId}`, fields);
    await this.redis.expire(`ftf:p:${readingId}`, KEEP_SECONDS);
  }

  async presences(readingId: string): Promise<Presence[]> {
    const h = record(await this.redis.hgetall(`ftf:p:${readingId}`)) ?? {};
    const bySid = new Map<string, Presence>();
    for (const [field, value] of Object.entries(h)) {
      const cut = field.lastIndexOf('|');
      const sid = field.slice(0, cut);
      const key = field.slice(cut + 1);
      const p = bySid.get(sid) ?? { sid, identity: '' };
      if (key === 'identity') p.identity = value;
      else if (key === 'joinedAt' || key === 'leftAt' || key === 'joinedHint') p[key] = Number(value);
      bySid.set(sid, p);
    }
    return [...bySid.values()];
  }

  async readerHeartbeat(until: number): Promise<void> {
    await this.redis.set('ftf:reader', String(until), { pxat: until });
  }

  async readerAvailableUntil(): Promise<number> {
    return Number((await this.redis.get<string>('ftf:reader')) ?? 0);
  }

  async seen(key: string): Promise<boolean> {
    return (await this.redis.exists(`ftf:k:${key}`)) === 1;
  }

  async remember(key: string, seconds: number): Promise<void> {
    await this.redis.set(`ftf:k:${key}`, '1', { ex: seconds });
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`ftf:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }

  private async byId(ids: string[]): Promise<Reading[]> {
    if (ids.length === 0) return [];
    const p = this.redis.pipeline();
    for (const id of ids) p.hgetall(`ftf:r:${id}`);
    const hashes = ((await p.exec()) as unknown[]).map(record);
    return hashes.filter((h): h is Record<string, string> => !!h && !!h.id).map(fromHash);
  }
}

const num = (v: string | undefined): number | null => (v ? Number(v) : null);

function toHash(r: Reading): Record<string, string> {
  return {
    id: r.id,
    room: r.room,
    clientId: r.clientId,
    clientName: r.clientName,
    maxMinutes: String(r.maxMinutes),
    pricePerMinute: String(r.pricePerMinute),
    currency: r.currency,
    status: r.status,
    createdAt: String(r.createdAt),
    checkoutSessionId: r.checkoutSessionId ?? '',
    checkoutUrl: r.checkoutUrl ?? '',
    paymentIntentId: r.paymentIntentId ?? '',
    authorizedAt: r.authorizedAt === null ? '' : String(r.authorizedAt),
    endedAt: r.endedAt === null ? '' : String(r.endedAt),
    endReason: r.endReason ?? '',
    billedMinutes: r.billedMinutes === null ? '' : String(r.billedMinutes),
    amount: r.amount === null ? '' : String(r.amount),
  };
}

function fromHash(h: Record<string, string>): Reading {
  return {
    id: h.id,
    room: h.room,
    clientId: h.clientId,
    clientName: h.clientName,
    maxMinutes: Number(h.maxMinutes),
    pricePerMinute: Number(h.pricePerMinute),
    currency: h.currency,
    status: h.status as ReadingStatus,
    createdAt: Number(h.createdAt),
    checkoutSessionId: h.checkoutSessionId || null,
    checkoutUrl: h.checkoutUrl || null,
    paymentIntentId: h.paymentIntentId || null,
    authorizedAt: num(h.authorizedAt),
    endedAt: num(h.endedAt),
    endReason: (h.endReason || null) as EndReason | null,
    billedMinutes: num(h.billedMinutes),
    amount: num(h.amount),
  };
}
