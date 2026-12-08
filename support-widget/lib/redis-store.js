import { CALL_SECONDS, ENDED_SECONDS, MAX_WAITING, WAIT_SECONDS, normalize } from './store.js';

// Keys, all under "sw:":
//   sw:t:<id>   hash: the ticket; expires while the visitor stops asking
//   sw:q        sorted set of waiting ticket ids, by the time they arrived
//   sw:h:<key>  a rate-limit counter

// One script answers a ticket, so two agents who press Answer at the same
// moment can never both get it. Redis runs a script without interleaving
// other commands.
const ACCEPT = `
local t = KEYS[1]
if redis.call('HGET', t, 'state') ~= 'waiting' then return 0 end
redis.call('HSET', t, 'state', 'accepted', 'agent', ARGV[1], 'agentName', ARGV[2])
redis.call('EXPIRE', t, tonumber(ARGV[3]))
redis.call('ZREM', KEYS[2], ARGV[4])
return 1
`;

const END = `
local t = KEYS[1]
if redis.call('EXISTS', t) == 0 then return 0 end
redis.call('HSET', t, 'state', 'ended')
redis.call('EXPIRE', t, tonumber(ARGV[1]))
redis.call('ZREM', KEYS[2], ARGV[2])
return 1
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore {
  /** @param {import('@upstash/redis').Redis} redis */
  constructor(redis) {
    this.redis = redis;
  }

  async create(ticket) {
    if ((await this.waiting()).length >= MAX_WAITING) return false;
    const key = `sw:t:${ticket.id}`;
    const t = { ...ticket, state: 'waiting', agent: '', agentName: '' };
    const p = this.redis.multi();
    p.hset(key, Object.fromEntries(Object.entries(t).map(([k, v]) => [k, String(v)])));
    p.expire(key, WAIT_SECONDS);
    p.zadd('sw:q', { score: t.createdAt, member: t.id });
    await p.exec();
    return true;
  }

  async get(id) {
    return normalize(await this.redis.hgetall(`sw:t:${id}`));
  }

  async touch(id) {
    const t = await this.get(id);
    if (t?.state === 'waiting') await this.redis.expire(`sw:t:${id}`, WAIT_SECONDS);
    return t;
  }

  async waiting() {
    const ids = await this.redis.zrange('sw:q', 0, MAX_WAITING - 1);
    if (ids.length === 0) return [];
    const p = this.redis.pipeline();
    for (const id of ids) p.hgetall(`sw:t:${id}`);
    const rows = (await p.exec()).map(normalize);
    const gone = ids.filter((_, i) => rows[i]?.state !== 'waiting');
    if (gone.length) await this.redis.zrem('sw:q', ...gone);
    return rows.filter((t) => t?.state === 'waiting');
  }

  async accept(id, agent, agentName) {
    const ok = await this.redis.eval(ACCEPT, [`sw:t:${id}`, 'sw:q'], [agent, agentName, String(CALL_SECONDS), id]);
    return Number(ok) === 1 ? this.get(id) : null;
  }

  async end(id) {
    const before = await this.get(id);
    if (!before) return null;
    await this.redis.eval(END, [`sw:t:${id}`, 'sw:q'], [String(ENDED_SECONDS), id]);
    return before;
  }

  async hit(key, limit, windowSeconds) {
    const n = await this.redis.eval(HIT, [`sw:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }
}
