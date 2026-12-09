// The matching queue and the sessions, on the store (memory or Redis). A short
// lock around each match keeps two people who ask at the same moment from both
// taking the same partner.
import { withLock, type Kv } from './kv';

export interface Learner {
  id: string;
  name: string;
  /** The language the person speaks natively and can teach. */
  speaks: string;
  /** The language the person is learning. */
  learns: string;
}

interface Waiting extends Learner {
  /** When they started waiting, ms. */
  since: number;
  /** When they last asked, ms. */
  seen: number;
}

export interface Session {
  room: string;
  a: Learner;
  b: Learner;
  /** The language of the first half and of the second. The same for a one-way match. */
  first: string;
  second: string;
  startAt: number;
  switchAt: number;
  endAt: number;
}

export type MatchResult = { status: 'waiting' } | { status: 'banned' } | { status: 'matched'; session: Session; partner: Learner };

/** A waiting person who has not asked for 15 seconds has left. */
export const WAITING_TTL_MS = 15_000;
/** After this wait, a one-way match is offered: one teaches, the other learns. */
export const ONE_WAY_AFTER_MS = 20_000;
/** Two people who were paired are not paired again for this long. */
export const RECENT_SECONDS = 300;

/** Length of a session: SESSION_SECONDS, 15 minutes by default. */
export function sessionSeconds(): number {
  const n = Number(process.env.SESSION_SECONDS);
  return Number.isInteger(n) && n >= 30 ? n : 900;
}

export async function match(store: Kv, me: Learner, now: number): Promise<MatchResult> {
  if (await store.get(`ban:${me.id}`)) return { status: 'banned' };
  return withLock(store, 'match', async () => {
    // Already paired by someone else's request.
    const room = await store.get<string>(`ticket:${me.id}`);
    const existing = room ? await store.get<Session>(`session:${room}`) : null;
    if (existing && existing.endAt > now) return { status: 'matched', session: existing, partner: existing.a.id === me.id ? existing.b : existing.a };

    const queue = ((await store.get<Waiting[]>('waiting')) ?? []).filter((w) => now - w.seen <= WAITING_TTL_MS);
    const mine = queue.find((w) => w.id === me.id);
    const since = mine && mine.speaks === me.speaks && mine.learns === me.learns ? mine.since : now;
    const others = queue.filter((w) => w.id !== me.id);

    const recent = await Promise.all(others.map((w) => store.get(`recent:${pairKey(me.id, w.id)}`)));
    const candidates = others.filter((_, i) => !recent[i]);
    // First choice: each teaches the other.
    let partner = candidates.find((w) => w.speaks === me.learns && w.learns === me.speaks);
    // After a while: someone who speaks what I learn, or learns what I speak,
    // when both of us have waited long enough.
    if (!partner && now - since >= ONE_WAY_AFTER_MS) {
      partner = candidates.find((w) => now - w.since >= ONE_WAY_AFTER_MS && (w.speaks === me.learns || w.learns === me.speaks));
    }

    if (!partner) {
      await store.set('waiting', [...others, { ...me, since, seen: now }], 3600);
      return { status: 'waiting' };
    }

    const half = (sessionSeconds() * 1000) / 2;
    const a = strip(partner);
    const reciprocal = a.speaks === me.learns && a.learns === me.speaks;
    // a waited longer: the first half is in the language a learns. In a
    // one-way match, both halves are in the language one speaks and the other learns.
    const shared = a.learns === me.speaks ? a.learns : me.learns;
    const session: Session = {
      room: `lx-${crypto.randomUUID()}`,
      a,
      b: me,
      first: reciprocal ? a.learns : shared,
      second: reciprocal ? me.learns : shared,
      startAt: now,
      switchAt: now + half,
      endAt: now + 2 * half,
    };
    const ttl = sessionSeconds() + 3600;
    await store.set(`session:${session.room}`, session, ttl);
    await store.set(`ticket:${me.id}`, session.room, ttl);
    await store.set(`ticket:${partner.id}`, session.room, ttl);
    await store.set(`recent:${pairKey(me.id, partner.id)}`, 1, RECENT_SECONDS);
    await store.set('waiting', others.filter((w) => w.id !== partner!.id), 3600);
    return { status: 'matched', session, partner: strip(partner) };
  });
}

/** The session the person was last paired into, while it lasts and a while after. */
export async function sessionOfLearner(store: Kv, id: string): Promise<Session | null> {
  const room = await store.get<string>(`ticket:${id}`);
  return room ? store.get<Session>(`session:${room}`) : null;
}

/** Out of the queue and out of the current session (Next partner, Stop). */
export async function leave(store: Kv, id: string): Promise<void> {
  await withLock(store, 'match', async () => {
    const queue = (await store.get<Waiting[]>('waiting')) ?? [];
    await store.set('waiting', queue.filter((w) => w.id !== id), 3600);
    await store.del(`ticket:${id}`);
  });
}

export async function ban(store: Kv, id: string, seconds: number): Promise<void> {
  await store.set(`ban:${id}`, 1, seconds);
}

function pairKey(x: string, y: string): string {
  return x < y ? `${x}:${y}` : `${y}:${x}`;
}

function strip(w: Learner): Learner {
  return { id: w.id, name: w.name, speaks: w.speaks, learns: w.learns };
}
