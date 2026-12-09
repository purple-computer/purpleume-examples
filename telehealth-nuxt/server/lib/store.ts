// Where visits are kept: their status, who is waiting and since when. In
// memory on your computer and in the container (one instance), in Upstash
// Redis when it is configured. On Vercel every function instance has its own
// memory, so Redis is required there.
import type { Redis } from '@upstash/redis';

export type Status = 'open' | 'waiting' | 'admitted' | 'ended';

export interface Visit {
  id: string;
  status: Status;
  createdAt: number;
  /** The patient's identity, set by the first check-in. */
  patient?: string;
  name?: string;
  waitingSince?: number;
  admittedAt?: number;
  endedAt?: number;
  /** From the room.started and room.finished webhooks, when they are set up. */
  roomStartedAt?: number;
  roomFinishedAt?: number;
}

export type Refusal = 'missing' | 'taken' | 'ended' | 'not_waiting';
export type Result = { visit: Visit } | { error: Refusal };
export type RoomField = 'roomStartedAt' | 'roomFinishedAt';

export interface Store {
  create(id: string, now: number): Promise<Visit>;
  get(id: string): Promise<Visit | null>;
  /** The newest visits first, at most LIST_MAX. */
  list(): Promise<Visit[]>;
  /** The first patient to check in owns the visit; the same patient may check in again. */
  checkIn(id: string, identity: string, name: string, now: number): Promise<Result>;
  /** Only a waiting visit can be admitted. */
  admit(id: string, now: number): Promise<Result>;
  /** An ended visit stays ended. */
  end(id: string, now: number): Promise<Result>;
  /** Writes a time from the webhook; the first room.started is kept. */
  noteRoom(id: string, field: RoomField, at: number): Promise<boolean>;
  /** True the first time a webhook event id is seen: deliveries can repeat. */
  firstDelivery(eventId: string): Promise<boolean>;
}

/** A visit is forgotten 12 hours after it was created. */
export const VISIT_TTL_SECONDS = 12 * 3600;
/** The clinic list shows the newest visits, at most this many. */
export const LIST_MAX = 50;
const EVENT_TTL_SECONDS = 7 * 24 * 3600;

export class MemoryStore implements Store {
  private visits = new Map<string, Visit>();
  private events = new Map<string, number>();
  constructor(private now: () => number = Date.now) {}

  private live(id: string): Visit | null {
    const v = this.visits.get(id);
    if (v && v.createdAt + VISIT_TTL_SECONDS * 1000 < this.now()) this.visits.delete(id);
    return this.visits.get(id) ?? null;
  }

  async create(id: string, now: number): Promise<Visit> {
    const visit: Visit = { id, status: 'open', createdAt: now };
    this.visits.set(id, visit);
    return { ...visit };
  }
  async get(id: string): Promise<Visit | null> {
    const v = this.live(id);
    return v && { ...v };
  }
  async list(): Promise<Visit[]> {
    return [...this.visits.keys()]
      .map((id) => this.live(id))
      .filter((v): v is Visit => v !== null)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, LIST_MAX)
      .map((v) => ({ ...v }));
  }
  async checkIn(id: string, identity: string, name: string, now: number): Promise<Result> {
    const v = this.live(id);
    if (!v) return { error: 'missing' };
    if (v.status === 'ended') return { error: 'ended' };
    if (v.patient && v.patient !== identity) return { error: 'taken' };
    v.patient = identity;
    v.name = name;
    if (v.status === 'open') {
      v.status = 'waiting';
      v.waitingSince = now;
    }
    return { visit: { ...v } };
  }
  async admit(id: string, now: number): Promise<Result> {
    const v = this.live(id);
    if (!v) return { error: 'missing' };
    if (v.status !== 'waiting') return { error: 'not_waiting' };
    v.status = 'admitted';
    v.admittedAt = now;
    return { visit: { ...v } };
  }
  async end(id: string, now: number): Promise<Result> {
    const v = this.live(id);
    if (!v) return { error: 'missing' };
    if (v.status !== 'ended') {
      v.status = 'ended';
      v.endedAt = now;
    }
    return { visit: { ...v } };
  }
  async noteRoom(id: string, field: RoomField, at: number): Promise<boolean> {
    const v = this.live(id);
    if (!v) return false;
    if (field === 'roomStartedAt' && v.roomStartedAt) return true;
    v[field] = at;
    return true;
  }
  async firstDelivery(eventId: string): Promise<boolean> {
    const now = this.now();
    if (this.events.size > 10_000) for (const [k, t] of this.events) if (t <= now) this.events.delete(k);
    if ((this.events.get(eventId) ?? 0) > now) return false;
    this.events.set(eventId, now + EVENT_TTL_SECONDS * 1000);
    return true;
  }
}

// Redis keys, all under "th:":
//   th:v:<id>   hash: status, createdAt, patient, name, waitingSince, admittedAt, endedAt, roomStartedAt, roomFinishedAt
//   th:visits   sorted set: visit ids by creation time
//   th:e:<id>   a webhook event id already handled
// Check-in, admit and end are Lua scripts: Redis runs a script without
// interleaving other commands, so two patients with the same link cannot
// both own the visit.

// KEYS: visit hash. ARGV: identity, name, now.
const CHECK_IN = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'missing' end
if s == 'ended' then return 'ended' end
local p = redis.call('HGET', KEYS[1], 'patient')
if p and p ~= '' and p ~= ARGV[1] then return 'taken' end
redis.call('HSET', KEYS[1], 'patient', ARGV[1], 'name', ARGV[2])
if s == 'open' then redis.call('HSET', KEYS[1], 'status', 'waiting', 'waitingSince', ARGV[3]) end
return 'ok'
`;
const ADMIT = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'missing' end
if s ~= 'waiting' then return 'not_waiting' end
redis.call('HSET', KEYS[1], 'status', 'admitted', 'admittedAt', ARGV[1])
return 'ok'
`;
const END = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'missing' end
if s ~= 'ended' then redis.call('HSET', KEYS[1], 'status', 'ended', 'endedAt', ARGV[1]) end
return 'ok'
`;
// KEYS: visit hash. ARGV: field, time.
const NOTE = `
if not redis.call('HGET', KEYS[1], 'status') then return 'missing' end
if ARGV[1] == 'roomStartedAt' and redis.call('HGET', KEYS[1], 'roomStartedAt') then return 'ok' end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
return 'ok'
`;

function visitOf(id: string, h: Record<string, unknown> | null): Visit | null {
  if (!h || !h.status) return null;
  const has = (k: string) => h[k] !== undefined && h[k] !== null && h[k] !== '';
  const num = (k: string) => (has(k) ? Number(h[k]) : undefined);
  const str = (k: string) => (has(k) ? String(h[k]) : undefined);
  return {
    id,
    status: String(h.status) as Status,
    createdAt: Number(h.createdAt),
    patient: str('patient'),
    name: str('name'),
    waitingSince: num('waitingSince'),
    admittedAt: num('admittedAt'),
    endedAt: num('endedAt'),
    roomStartedAt: num('roomStartedAt'),
    roomFinishedAt: num('roomFinishedAt'),
  };
}

export class RedisStore implements Store {
  constructor(private redis: Redis) {}

  private key = (id: string) => `th:v:${id}`;
  private async run(script: string, id: string, args: string[]): Promise<Result> {
    const answer = String(await this.redis.eval(script, [this.key(id)], args));
    if (answer !== 'ok') return { error: answer as Refusal };
    const visit = await this.get(id);
    return visit ? { visit } : { error: 'missing' };
  }

  async create(id: string, now: number): Promise<Visit> {
    await this.redis.hset(this.key(id), { status: 'open', createdAt: now });
    await this.redis.expire(this.key(id), VISIT_TTL_SECONDS);
    await this.redis.zadd('th:visits', { score: now, member: id });
    await this.redis.zremrangebyscore('th:visits', 0, now - VISIT_TTL_SECONDS * 1000);
    return { id, status: 'open', createdAt: now };
  }
  async get(id: string): Promise<Visit | null> {
    return visitOf(id, await this.redis.hgetall(this.key(id)));
  }
  async list(): Promise<Visit[]> {
    const ids = await this.redis.zrange<string[]>('th:visits', 0, LIST_MAX - 1, { rev: true });
    const visits = await Promise.all(ids.map((id) => this.get(id)));
    return visits.filter((v): v is Visit => v !== null);
  }
  checkIn(id: string, identity: string, name: string, now: number): Promise<Result> {
    return this.run(CHECK_IN, id, [identity, name, String(now)]);
  }
  admit(id: string, now: number): Promise<Result> {
    return this.run(ADMIT, id, [String(now)]);
  }
  end(id: string, now: number): Promise<Result> {
    return this.run(END, id, [String(now)]);
  }
  async noteRoom(id: string, field: RoomField, at: number): Promise<boolean> {
    return String(await this.redis.eval(NOTE, [this.key(id)], [field, String(at)])) === 'ok';
  }
  async firstDelivery(eventId: string): Promise<boolean> {
    return (await this.redis.set(`th:e:${eventId}`, 1, { nx: true, ex: EVENT_TTL_SECONDS })) === 'OK';
  }
}
