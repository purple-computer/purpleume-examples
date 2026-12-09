import type { Redis } from '@upstash/redis';

import { DEFAULT_PREFIX, GONE_SECONDS, KEEP_SECONDS, RING_SECONDS, expiry, newCallId } from './store';
import type { Call, EndReason, StartResult, Store } from './store';

// Keys, all under "dc:":
//   dc:c:<id>      hash: one call (caller, callee, state, reason, endedBy, created, callerSeen, calleeSeen)
//   dc:u:<user>    the id of the user's latest call
//   dc:b:<a>|<b>   a block: a blocked b
//   dc:e:<key>     a webhook event id already handled
//   dc:h:<key>     a rate-limit counter

// One script checks both people and creates the call, so two people who call
// each other at the same moment get one call. Redis runs a script without
// interleaving other commands. The "is that call still going" test is the
// same as `expiry` in store.ts.
const START = `
local caller, callee, id = ARGV[1], ARGV[2], ARGV[3]
local now, ring, gone, keep = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
if redis.call('EXISTS', 'dc:b:' .. caller .. '|' .. callee) == 1 or redis.call('EXISTS', 'dc:b:' .. callee .. '|' .. caller) == 1 then
  return 'blocked'
end
for _, u in ipairs({caller, callee}) do
  local cid = redis.call('GET', 'dc:u:' .. u)
  if cid then
    local c = redis.call('HMGET', 'dc:c:' .. cid, 'state', 'created', 'callerSeen', 'calleeSeen')
    if c[1] then
      local created, cs, es = tonumber(c[2]), tonumber(c[3]), tonumber(c[4])
      if c[1] == 'ringing' and now - created <= ring and now - cs <= gone then return 'busy' end
      if c[1] == 'active' and now - cs <= gone and now - es <= gone then return 'busy' end
    end
  end
end
local k = 'dc:c:' .. id
redis.call('HSET', k, 'id', id, 'caller', caller, 'callee', callee, 'state', 'ringing', 'created', now, 'callerSeen', now, 'calleeSeen', 0)
redis.call('EXPIRE', k, keep)
redis.call('SET', 'dc:u:' .. caller, id, 'EX', keep)
redis.call('SET', 'dc:u:' .. callee, id, 'EX', keep)
return 'ok'
`;

// Notes that the user is still there, and returns the call.
const TOUCH = `
local k = KEYS[1]
local state = redis.call('HGET', k, 'state')
if not state then return {} end
if state ~= 'ended' then
  local field = 'calleeSeen'
  if redis.call('HGET', k, 'caller') == ARGV[1] then field = 'callerSeen' end
  redis.call('HSET', k, field, ARGV[2])
end
return redis.call('HGETALL', k)
`;

const ACCEPT = `
local k = KEYS[1]
local c = redis.call('HMGET', k, 'state', 'callee', 'created')
if c[1] ~= 'ringing' or c[2] ~= ARGV[1] or tonumber(ARGV[2]) - tonumber(c[3]) > tonumber(ARGV[3]) then return 0 end
redis.call('HSET', k, 'state', 'active', 'calleeSeen', ARGV[2])
return 1
`;

const END = `
local k = KEYS[1]
local state = redis.call('HGET', k, 'state')
if not state or state == 'ended' then return 0 end
redis.call('HSET', k, 'state', 'ended', 'reason', ARGV[1])
if ARGV[2] ~= '' then redis.call('HSET', k, 'endedBy', ARGV[2]) end
return 1
`;

const HIT = `
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
`;

function toCall(fields: Record<string, unknown> | unknown[] | null): Call | null {
  if (!fields) return null;
  // HGETALL inside a script comes back as [field, value, field, value, ...].
  let h: Record<string, unknown> = {};
  if (Array.isArray(fields)) {
    for (let i = 0; i + 1 < fields.length; i += 2) h[String(fields[i])] = fields[i + 1];
  } else {
    h = fields;
  }
  if (!h.id || !h.state) return null;
  return {
    id: String(h.id),
    caller: String(h.caller),
    callee: String(h.callee),
    state: String(h.state) as Call['state'],
    ...(h.reason ? { reason: String(h.reason) as EndReason } : {}),
    ...(h.endedBy ? { endedBy: String(h.endedBy) } : {}),
    created: Number(h.created),
    callerSeen: Number(h.callerSeen),
    calleeSeen: Number(h.calleeSeen),
  };
}

/** The store in Upstash Redis, shared by every instance of the application. */
export class RedisStore implements Store {
  constructor(
    private redis: Redis,
    private prefix: string = DEFAULT_PREFIX,
  ) {}

  async start(caller: string, callee: string): Promise<StartResult> {
    const id = newCallId(this.prefix);
    const args = [caller, callee, id, Date.now(), RING_SECONDS * 1000, GONE_SECONDS * 1000, KEEP_SECONDS].map(String);
    const r = await this.redis.eval<string[], string>(START, [], args);
    if (r === 'blocked' || r === 'busy') return { ok: false, reason: r };
    const call = await this.get(id);
    return call ? { ok: true, call } : { ok: false, reason: 'busy' };
  }

  async poll(userId: string): Promise<Call | null> {
    const id = await this.redis.get<string>(`dc:u:${userId}`);
    if (!id) return null;
    const fields = await this.redis.eval<string[], unknown[]>(TOUCH, [`dc:c:${id}`], [userId, String(Date.now())]);
    return this.settle(toCall(fields));
  }

  async get(id: string): Promise<Call | null> {
    return this.settle(toCall(await this.redis.hgetall<Record<string, unknown>>(`dc:c:${id}`)));
  }

  async accept(id: string, userId: string): Promise<Call | null> {
    const ok = await this.redis.eval<string[], number>(ACCEPT, [`dc:c:${id}`], [userId, String(Date.now()), String(RING_SECONDS * 1000)]);
    return ok ? this.get(id) : null;
  }

  async end(id: string, reason: EndReason, by: string | null): Promise<Call | null> {
    await this.redis.eval<string[], number>(END, [`dc:c:${id}`], [reason, by ?? '']);
    return this.get(id);
  }

  async block(blocker: string, blocked: string, seconds: number): Promise<void> {
    await this.redis.set(`dc:b:${blocker}|${blocked}`, '1', { ex: seconds });
  }

  async once(key: string, seconds: number): Promise<boolean> {
    return (await this.redis.set(`dc:e:${key}`, '1', { nx: true, ex: seconds })) === 'OK';
  }

  async forget(key: string): Promise<void> {
    await this.redis.del(`dc:e:${key}`);
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`dc:h:${key}`], [String(windowSeconds)]);
    return n <= limit;
  }

  /** Ends a call that has run out (see `expiry`), and returns it as it is now. */
  private async settle(call: Call | null): Promise<Call | null> {
    if (!call) return null;
    const reason = expiry(call, Date.now());
    if (!reason) return call;
    await this.redis.eval<string[], number>(END, [`dc:c:${call.id}`], [reason, '']);
    return { ...call, state: 'ended', reason };
  }
}
