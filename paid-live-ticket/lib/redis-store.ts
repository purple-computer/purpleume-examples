import { Redis } from '@upstash/redis';

import type { PaidResult, ReserveResult, Store, Ticket, TicketStatus } from './store';

// Keys, all under "plt:":
//   plt:t:<id>     hash: a ticket (the fields of the Ticket type)
//   plt:held       sorted set of pending ticket ids, by holdUntil
//   plt:sold       set of paid ticket ids
//   plt:pi:<pi>    the ticket id of a Stripe PaymentIntent
//   plt:k:<key>    a remembered key (a processed Stripe event)
//   plt:h:<key>    a rate-limit counter

/** Tickets are kept this long after they were made, then expire. */
const KEEP_SECONDS = 180 * 24 * 3600;

// Redis runs a script without interleaving other commands: the count and the
// new ticket are one step, so two buyers cannot both get the last seat.
const RESERVE = `
local id, now, cap, hold, keep = ARGV[1], tonumber(ARGV[2]), tonumber(ARGV[3]), ARGV[4], tonumber(ARGV[5])
redis.call('ZREMRANGEBYSCORE', 'plt:held', '-inf', now)
if redis.call('SCARD', 'plt:sold') + redis.call('ZCARD', 'plt:held') >= cap then return 'sold_out' end
local t = 'plt:t:' .. id
redis.call('HSET', t, unpack(ARGV, 6))
redis.call('EXPIRE', t, keep)
redis.call('ZADD', 'plt:held', hold, id)
return 'ok'
`;

const MARK_PAID = `
local id, session, pi, keep = ARGV[1], ARGV[2], ARGV[3], tonumber(ARGV[4])
local t = 'plt:t:' .. id
if session == '' or redis.call('HGET', t, 'checkoutSessionId') ~= session then return 'missing' end
local st = redis.call('HGET', t, 'status')
if st == 'paid' or st == 'refunded' then return 'already' end
redis.call('HSET', t, 'status', 'paid', 'paymentIntent', pi)
redis.call('ZREM', 'plt:held', id)
redis.call('SADD', 'plt:sold', id)
if pi ~= '' then redis.call('SET', 'plt:pi:' .. pi, id, 'EX', keep) end
return 'paid'
`;

const EXPIRE = `
local id, session = ARGV[1], ARGV[2]
local t = 'plt:t:' .. id
if redis.call('HGET', t, 'status') ~= 'pending' or redis.call('HGET', t, 'checkoutSessionId') ~= session then return 0 end
redis.call('HSET', t, 'status', 'expired')
redis.call('ZREM', 'plt:held', id)
return 1
`;

const REFUND = `
local id = redis.call('GET', 'plt:pi:' .. ARGV[1])
if not id then return '' end
local t = 'plt:t:' .. id
local st = redis.call('HGET', t, 'status')
if st ~= 'paid' and st ~= 'refunded' then return '' end
redis.call('HSET', t, 'status', 'refunded')
redis.call('SREM', 'plt:sold', id)
return id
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
    this.redis = new Redis({ url, token, automaticDeserialization: false });
  }

  async reserve(ticket: Ticket, capacity: number, now: number): Promise<ReserveResult> {
    const fields = Object.entries(toHash(ticket)).flat();
    return this.redis.eval<string[], ReserveResult>(RESERVE, [], [ticket.id, String(now), String(capacity), String(ticket.holdUntil), String(KEEP_SECONDS), ...fields]);
  }

  async setCheckout(id: string, sessionId: string): Promise<void> {
    await this.redis.hset(`plt:t:${id}`, { checkoutSessionId: sessionId });
  }

  async ticket(id: string): Promise<Ticket | null> {
    const h = record(await this.redis.hgetall(`plt:t:${id}`));
    return h && h.id ? fromHash(h) : null;
  }

  async markPaid(id: string, sessionId: string, paymentIntent: string | null): Promise<PaidResult> {
    return this.redis.eval<string[], PaidResult>(MARK_PAID, [], [id, sessionId, paymentIntent ?? '', String(KEEP_SECONDS)]);
  }

  async expire(id: string, sessionId: string): Promise<void> {
    await this.redis.eval(EXPIRE, [], [id, sessionId]);
  }

  async refund(paymentIntent: string): Promise<Ticket | null> {
    const id = await this.redis.eval<string[], string>(REFUND, [], [paymentIntent]);
    return id ? this.ticket(String(id)) : null;
  }

  async counts(now: number): Promise<{ paid: number; held: number }> {
    const [paid, held] = await Promise.all([this.redis.scard('plt:sold'), this.redis.zcount('plt:held', `(${now}`, '+inf')]);
    return { paid: Number(paid), held: Number(held) };
  }

  async seen(key: string): Promise<boolean> {
    return (await this.redis.exists(`plt:k:${key}`)) === 1;
  }

  async remember(key: string, seconds: number): Promise<void> {
    await this.redis.set(`plt:k:${key}`, '1', { ex: seconds });
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`plt:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }
}

function toHash(t: Ticket): Record<string, string> {
  return {
    id: t.id,
    identity: t.identity,
    status: t.status,
    holdUntil: String(t.holdUntil),
    checkoutSessionId: t.checkoutSessionId ?? '',
    paymentIntent: t.paymentIntent ?? '',
    createdAt: String(t.createdAt),
  };
}

function fromHash(h: Record<string, string>): Ticket {
  return {
    id: h.id,
    identity: h.identity,
    status: h.status as TicketStatus,
    holdUntil: Number(h.holdUntil),
    checkoutSessionId: h.checkoutSessionId || null,
    paymentIntent: h.paymentIntent || null,
    createdAt: Number(h.createdAt),
  };
}
