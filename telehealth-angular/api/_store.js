// Where visits are kept: their status, who is waiting and since when. In
// memory on your computer and on Render (one instance), in Upstash Redis when
// UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set. On Vercel every
// function instance has its own memory, so Redis is required there.
import { Redis } from '@upstash/redis';

import { ConfigError } from './_lib.js';

/**
 * @typedef {'open' | 'waiting' | 'admitted' | 'ended'} Status
 * @typedef {{
 *   id: string,
 *   status: Status,
 *   createdAt: number,
 *   patient?: string,
 *   name?: string,
 *   waitingSince?: number,
 *   admittedAt?: number,
 *   endedAt?: number,
 * }} Visit
 * @typedef {{ visit: Visit } | { error: 'missing' | 'taken' | 'ended' | 'not_waiting' }} Result
 * @typedef {{
 *   create(id: string, now: number): Promise<Visit>,
 *   get(id: string): Promise<Visit | null>,
 *   list(): Promise<Visit[]>,
 *   checkIn(id: string, identity: string, name: string, now: number): Promise<Result>,
 *   admit(id: string, now: number): Promise<Result>,
 *   end(id: string, now: number): Promise<Result>,
 * }} Store
 */

/** A visit is forgotten 12 hours after it was created. */
export const VISIT_TTL_SECONDS = 12 * 3600;
/** The clinic list shows the newest visits, at most this many. */
export const LIST_MAX = 50;

/**
 * The rules, the same for both stores:
 * - the first patient to check in owns the visit; the same patient may check in again;
 * - only a waiting visit can be admitted;
 * - an ended visit stays ended.
 * @param {Visit | null} visit
 * @param {string} identity
 * @returns {Result | null} an error, or null when the check-in may go ahead
 */
export function checkInRefusal(visit, identity) {
  if (!visit) return { error: 'missing' };
  if (visit.status === 'ended') return { error: 'ended' };
  if (visit.patient && visit.patient !== identity) return { error: 'taken' };
  return null;
}

/** @returns {Store} */
export function memoryStore() {
  /** @type {Map<string, Visit>} */
  const visits = new Map();
  /** @param {string} id */
  const live = (id) => {
    const v = visits.get(id);
    if (v && v.createdAt + VISIT_TTL_SECONDS * 1000 < Date.now()) visits.delete(id);
    return visits.get(id) ?? null;
  };
  return {
    async create(id, now) {
      const visit = /** @type {Visit} */ ({ id, status: 'open', createdAt: now });
      visits.set(id, visit);
      return { ...visit };
    },
    async get(id) {
      const v = live(id);
      return v && { ...v };
    },
    async list() {
      return [...visits.keys()]
        .map(live)
        .filter((v) => v !== null)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, LIST_MAX)
        .map((v) => ({ ...v }));
    },
    async checkIn(id, identity, name, now) {
      const v = live(id);
      const refused = checkInRefusal(v, identity);
      if (refused || !v) return refused ?? { error: 'missing' };
      v.patient = identity;
      v.name = name;
      if (v.status === 'open') {
        v.status = 'waiting';
        v.waitingSince = now;
      }
      return { visit: { ...v } };
    },
    async admit(id, now) {
      const v = live(id);
      if (!v) return { error: 'missing' };
      if (v.status !== 'waiting') return { error: 'not_waiting' };
      v.status = 'admitted';
      v.admittedAt = now;
      return { visit: { ...v } };
    },
    async end(id, now) {
      const v = live(id);
      if (!v) return { error: 'missing' };
      if (v.status !== 'ended') {
        v.status = 'ended';
        v.endedAt = now;
      }
      return { visit: { ...v } };
    },
  };
}

// Redis keys, all under "th:":
//   th:v:<id>   hash: status, createdAt, patient, name, waitingSince, admittedAt, endedAt
//   th:visits   sorted set: visit ids by creation time
// Check-in and admit are Lua scripts: Redis runs a script without
// interleaving other commands, so two patients with the same link cannot
// both own the visit.

// KEYS: visit hash. ARGV: identity, name, now. Returns an error word or 'ok'.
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

// KEYS: visit hash. ARGV: now.
const ADMIT = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'missing' end
if s ~= 'waiting' then return 'not_waiting' end
redis.call('HSET', KEYS[1], 'status', 'admitted', 'admittedAt', ARGV[1])
return 'ok'
`;

// KEYS: visit hash. ARGV: now.
const END = `
local s = redis.call('HGET', KEYS[1], 'status')
if not s then return 'missing' end
if s ~= 'ended' then redis.call('HSET', KEYS[1], 'status', 'ended', 'endedAt', ARGV[1]) end
return 'ok'
`;

/**
 * @param {string} id
 * @param {Record<string, unknown> | null} h
 * @returns {Visit | null}
 */
function visitOf(id, h) {
  if (!h || !h.status) return null;
  /** @param {string} k */
  const num = (k) => (h[k] === undefined || h[k] === null || h[k] === '' ? undefined : Number(h[k]));
  /** @param {string} k */
  const str = (k) => (h[k] === undefined || h[k] === null || h[k] === '' ? undefined : String(h[k]));
  return {
    id,
    status: /** @type {Status} */ (String(h.status)),
    createdAt: Number(h.createdAt),
    patient: str('patient'),
    name: str('name'),
    waitingSince: num('waitingSince'),
    admittedAt: num('admittedAt'),
    endedAt: num('endedAt'),
  };
}

/**
 * @param {Redis} redis
 * @returns {Store}
 */
export function redisStore(redis) {
  /** @param {string} id */
  const key = (id) => `th:v:${id}`;
  /** @param {string} id */
  const get = async (id) => visitOf(id, await redis.hgetall(key(id)));
  /**
   * @param {string} script
   * @param {string} id
   * @param {string[]} args
   * @returns {Promise<Result>}
   */
  const run = async (script, id, args) => {
    const answer = String(await redis.eval(script, [key(id)], args));
    if (answer !== 'ok') return { error: /** @type {'missing'} */ (answer) };
    const visit = await get(id);
    return visit ? { visit } : { error: 'missing' };
  };
  return {
    async create(id, now) {
      await redis.hset(key(id), { status: 'open', createdAt: now });
      await redis.expire(key(id), VISIT_TTL_SECONDS);
      await redis.zadd('th:visits', { score: now, member: id });
      await redis.zremrangebyscore('th:visits', 0, now - VISIT_TTL_SECONDS * 1000);
      return { id, status: 'open', createdAt: now };
    },
    get,
    async list() {
      const ids = /** @type {string[]} */ (await redis.zrange('th:visits', 0, LIST_MAX - 1, { rev: true }));
      const visits = await Promise.all(ids.map(get));
      return visits.filter((v) => v !== null);
    },
    checkIn: (id, identity, name, now) => run(CHECK_IN, id, [identity, name, String(now)]),
    admit: (id, now) => run(ADMIT, id, [String(now)]),
    end: (id, now) => run(END, id, [String(now)]),
  };
}

/** @type {Store | undefined} */
let current;
/** The store for this process: Redis when it is configured, memory otherwise. */
export function store() {
  if (current) return current;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return (current = redisStore(new Redis({ url, token })));
  if (process.env.VERCEL) throw new ConfigError('Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN: on Vercel, visits are kept in Redis (see .env.example).');
  return (current = memoryStore());
}
/** For the tests. @param {Store} s */
export function setStore(s) {
  current = s;
}
