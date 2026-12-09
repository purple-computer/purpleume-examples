// Who came and for how long, from purpleUMe's participant webhooks. No I/O,
// so that it can be tested.

import type { Presence } from './store';

/** A side that has not joined this long after the start is a no-show. */
export const NO_SHOW_AFTER_MS = 10 * 60_000;

export type Side = {
  /** First arrival, or null. */
  firstJoined: number | null;
  /** Last departure, or null. */
  lastLeft: number | null;
  /** In the room now, as far as the webhooks have said. */
  here: boolean;
  /** Time in the room, reconnects counted once. */
  ms: number;
  /**
   * waiting: not here yet, the start plus NO_SHOW_AFTER_MS has not passed.
   * on_time / late: joined before or after that. no_show: never joined in time.
   */
  arrival: 'waiting' | 'on_time' | 'late' | 'no_show';
};

export type Attendance = { coach: Side; client: Side; /** Both in the room at once. */ togetherMs: number };

type Span = [number, number];

/**
 * Builds the attendance of one booking. Events are paired by connection
 * (sid), not by order: webhook deliveries can arrive late, twice or out of
 * order, and a reconnect can join before the old connection is reported as
 * left. A connection still open counts until now, and never past the end of
 * the slot.
 */
export function attendance(events: Presence[], booking: { start: number; end: number }, now: number): Attendance {
  const coach = spans(events.filter((e) => e.who === 'coach'), booking.end, now);
  const client = spans(events.filter((e) => e.who === 'client'), booking.end, now);
  return {
    coach: side(coach, booking.start, now),
    client: side(client, booking.start, now),
    togetherMs: length(intersect(coach.spans, client.spans)),
  };
}

function spans(events: Presence[], end: number, now: number) {
  const bySid = new Map<string, { joined?: number; left?: number }>();
  for (const e of events) {
    const c = bySid.get(e.sid) ?? {};
    if (e.kind === 'joined') c.joined = Math.min(c.joined ?? Infinity, e.at);
    else c.left = Math.max(c.left ?? -Infinity, e.at);
    bySid.set(e.sid, c);
  }
  const list: Span[] = [];
  let here = false;
  let lastLeft: number | null = null;
  for (const c of bySid.values()) {
    if (c.joined === undefined) continue; // a departure whose arrival has not come yet
    if (c.left === undefined) here = true;
    else lastLeft = Math.max(lastLeft ?? -Infinity, c.left);
    const stop = c.left ?? Math.min(now, end);
    if (stop > c.joined) list.push([c.joined, stop]);
    else list.push([c.joined, c.joined]);
  }
  const firstJoined = list.length ? Math.min(...list.map((s) => s[0])) : null;
  return { spans: merge(list), here, lastLeft, firstJoined };
}

function side(s: ReturnType<typeof spans>, start: number, now: number): Side {
  const deadline = start + NO_SHOW_AFTER_MS;
  let arrival: Side['arrival'];
  if (s.firstJoined !== null) arrival = s.firstJoined <= deadline ? 'on_time' : 'late';
  else arrival = now >= deadline ? 'no_show' : 'waiting';
  return { firstJoined: s.firstJoined, lastLeft: s.lastLeft, here: s.here, ms: length(s.spans), arrival };
}

function merge(list: Span[]): Span[] {
  const sorted = [...list].sort((a, b) => a[0] - b[0]);
  const out: Span[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

function intersect(x: Span[], y: Span[]): Span[] {
  const out: Span[] = [];
  for (const [a, b] of x) for (const [c, d] of y) if (Math.max(a, c) < Math.min(b, d)) out.push([Math.max(a, c), Math.min(b, d)]);
  return out;
}

function length(list: Span[]): number {
  return list.reduce((n, [a, b]) => n + (b - a), 0);
}
