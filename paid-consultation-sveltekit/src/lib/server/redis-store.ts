import { Redis } from '@upstash/redis';

import { MAX_MINUTES, overlaps } from './rules.ts';
import type { Booking, BookingStatus, HoldResult, PaidResult, Slot, SlotWithBooking, Store } from './store.ts';

// Keys, all under "pc:":
//   pc:slots      sorted set of slot ids, by start time
//   pc:s:<id>     hash: a slot (start, end, price, booking)
//   pc:b:<id>     hash: a booking (the fields of the Booking type)
//   pc:close      sorted set of paid booking ids, by end time, until their room is closed
//   pc:k:<key>    a remembered key (a processed Stripe event)
//   pc:h:<key>    a rate-limit counter

/** Slots and bookings are kept for 30 days after the end, then expire. */
const KEEP_MS = 30 * 24 * 3600_000;

// A booking holds its slot when it is paid, or pending and its hold has not
// run out. The scripts below check that and change the slot in one step:
// Redis runs a script without interleaving other commands, so two clients
// can never both get the same slot.
const HOLDS = `
local function holds(id, now)
  if not id or id == '' then return false end
  local b = 'pc:b:' .. id
  local st = redis.call('HGET', b, 'status')
  if st == 'paid' then return true end
  return st == 'pending' and tonumber(redis.call('HGET', b, 'holdUntil') or '0') > now
end
`;

const HOLD = `${HOLDS}
local sid, bid, now, keep = ARGV[1], ARGV[2], tonumber(ARGV[3]), ARGV[4]
local s = 'pc:s:' .. sid
if redis.call('EXISTS', s) == 0 then return 'missing' end
if holds(redis.call('HGET', s, 'booking'), now) then return 'taken' end
local b = 'pc:b:' .. bid
redis.call('HSET', b, unpack(ARGV, 5))
redis.call('PEXPIREAT', b, keep)
redis.call('HSET', s, 'booking', bid)
return 'ok'
`;

const MARK_PAID = `${HOLDS}
local bid, session, now = ARGV[1], ARGV[2], tonumber(ARGV[3])
local b = 'pc:b:' .. bid
if redis.call('HGET', b, 'checkoutSessionId') ~= session then return 'missing' end
if redis.call('HGET', b, 'status') == 'paid' then return 'already' end
local s = 'pc:s:' .. redis.call('HGET', b, 'slotId')
if redis.call('EXISTS', s) == 0 then return 'conflict' end
local owner = redis.call('HGET', s, 'booking')
if owner ~= bid and holds(owner, now) then return 'conflict' end
redis.call('HSET', b, 'status', 'paid')
redis.call('HSET', s, 'booking', bid)
redis.call('ZADD', 'pc:close', redis.call('HGET', b, 'end'), bid)
return 'paid'
`;

const RELEASE = `
local bid, session = ARGV[1], ARGV[2]
local b = 'pc:b:' .. bid
if redis.call('HGET', b, 'status') ~= 'pending' or redis.call('HGET', b, 'checkoutSessionId') ~= session then return 0 end
redis.call('HSET', b, 'status', 'expired')
local s = 'pc:s:' .. redis.call('HGET', b, 'slotId')
if redis.call('HGET', s, 'booking') == bid then redis.call('HSET', s, 'booking', '') end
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

  async addSlot(slot: Slot): Promise<'ok' | 'overlap'> {
    // A slot that overlaps this one starts at most MAX_MINUTES before it.
    const near = await this.redis.zrange<string[]>('pc:slots', slot.start - MAX_MINUTES * 60_000, `(${slot.end}`, { byScore: true });
    for (const other of await this.slotsById(near)) if (overlaps(slot, other)) return 'overlap';
    await this.redis.hset(`pc:s:${slot.id}`, { start: slot.start, end: slot.end, price: slot.price, booking: '' });
    await this.redis.pexpireat(`pc:s:${slot.id}`, slot.end + KEEP_MS);
    await this.redis.zadd('pc:slots', { score: slot.start, member: slot.id });
    await this.redis.zremrangebyscore('pc:slots', '-inf', Date.now() - KEEP_MS);
    return 'ok';
  }

  async deleteSlot(id: string, now: number): Promise<'ok' | 'booked' | 'missing'> {
    const [slot] = await this.slotsById([id]);
    if (!slot) return 'missing';
    const booking = slot.bookingId ? await this.booking(slot.bookingId) : null;
    if (booking && (booking.status === 'paid' || (booking.status === 'pending' && booking.holdUntil > now))) return 'booked';
    await this.redis.del(`pc:s:${id}`);
    await this.redis.zrem('pc:slots', id);
    return 'ok';
  }

  async slots(from: number): Promise<SlotWithBooking[]> {
    const ids = await this.redis.zrange<string[]>('pc:slots', from - MAX_MINUTES * 60_000, '+inf', { byScore: true });
    const slots = (await this.slotsById(ids)).filter((s) => s.end > from);
    const bookings = await this.bookingsById(slots.map((s) => s.bookingId).filter((id): id is string => !!id));
    const byId = new Map(bookings.map((b) => [b.id, b]));
    return slots.map((slot) => ({ slot, booking: (slot.bookingId && byId.get(slot.bookingId)) || null }));
  }

  async hold(booking: Booking, now: number): Promise<HoldResult> {
    const fields = Object.entries(toHash(booking)).flat();
    return this.redis.eval<string[], HoldResult>(HOLD, [], [booking.slotId, booking.id, String(now), String(booking.end + KEEP_MS), ...fields]);
  }

  async setCheckout(bookingId: string, sessionId: string, url: string): Promise<void> {
    await this.redis.hset(`pc:b:${bookingId}`, { checkoutSessionId: sessionId, checkoutUrl: url });
  }

  async booking(id: string): Promise<Booking | null> {
    const [b] = await this.bookingsById([id]);
    return b ?? null;
  }

  async markPaid(bookingId: string, sessionId: string, now: number): Promise<PaidResult> {
    if (!sessionId) return 'missing';
    return this.redis.eval<string[], PaidResult>(MARK_PAID, [], [bookingId, sessionId, String(now)]);
  }

  async release(bookingId: string, sessionId: string | null): Promise<void> {
    await this.redis.eval(RELEASE, [], [bookingId, sessionId ?? '']);
  }

  async dueToClose(now: number): Promise<Booking[]> {
    const ids = await this.redis.zrange<string[]>('pc:close', '-inf', now, { byScore: true });
    const bookings = await this.bookingsById(ids);
    // Bookings that expired out of Redis meanwhile are dropped from the set.
    const found = new Set(bookings.map((b) => b.id));
    const gone = ids.filter((id) => !found.has(id));
    if (gone.length) await this.redis.zrem('pc:close', ...(gone as [string, ...string[]]));
    return bookings.filter((b) => !b.closed);
  }

  async markClosed(bookingId: string): Promise<void> {
    await this.redis.hset(`pc:b:${bookingId}`, { closed: '1' });
    await this.redis.zrem('pc:close', bookingId);
  }

  async seen(key: string): Promise<boolean> {
    return (await this.redis.exists(`pc:k:${key}`)) === 1;
  }

  async remember(key: string, seconds: number): Promise<void> {
    await this.redis.set(`pc:k:${key}`, '1', { ex: seconds });
  }

  async hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const n = await this.redis.eval<string[], number>(HIT, [`pc:h:${key}`], [String(windowSeconds)]);
    return Number(n) <= limit;
  }

  private async slotsById(ids: string[]): Promise<Slot[]> {
    if (ids.length === 0) return [];
    const p = this.redis.pipeline();
    for (const id of ids) p.hgetall(`pc:s:${id}`);
    const hashes = ((await p.exec()) as unknown[]).map(record);
    const slots: Slot[] = [];
    hashes.forEach((h, i) => {
      if (!h || !h.start) return;
      slots.push({ id: ids[i]!, start: Number(h.start), end: Number(h.end), price: Number(h.price), bookingId: h.booking || null });
    });
    return slots;
  }

  private async bookingsById(ids: string[]): Promise<Booking[]> {
    if (ids.length === 0) return [];
    const p = this.redis.pipeline();
    for (const id of ids) p.hgetall(`pc:b:${id}`);
    const hashes = ((await p.exec()) as unknown[]).map(record);
    return hashes.filter((h): h is Record<string, string> => !!h && !!h.id).map(fromHash);
  }
}

function toHash(b: Booking): Record<string, string> {
  return {
    id: b.id,
    slotId: b.slotId,
    start: String(b.start),
    end: String(b.end),
    price: String(b.price),
    status: b.status,
    clientId: b.clientId,
    clientName: b.clientName,
    holdUntil: String(b.holdUntil),
    checkoutSessionId: b.checkoutSessionId ?? '',
    checkoutUrl: b.checkoutUrl ?? '',
    room: b.room,
    closed: b.closed ? '1' : '0',
  };
}

function fromHash(h: Record<string, string>): Booking {
  return {
    id: h.id ?? '',
    slotId: h.slotId ?? '',
    start: Number(h.start),
    end: Number(h.end),
    price: Number(h.price),
    status: h.status as BookingStatus,
    clientId: h.clientId ?? '',
    clientName: h.clientName ?? '',
    holdUntil: Number(h.holdUntil),
    checkoutSessionId: h.checkoutSessionId || null,
    checkoutUrl: h.checkoutUrl || null,
    room: h.room ?? '',
    closed: h.closed === '1',
  };
}
