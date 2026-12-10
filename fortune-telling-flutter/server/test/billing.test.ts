import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  amountFor,
  billableMinutes,
  decide,
  EMPTY_END_MS,
  everyoneLeft,
  FREE_SECONDS,
  joinDecision,
  mergePresence,
  NO_SHOW_MS,
  OVERTIME_MS,
  parsePrice,
  presenceUpdate,
  presentIntervals,
  SETTLE_WAIT_MS,
  togetherSeconds,
} from '../lib/billing.ts';
import type { Presence, PresenceEvent, ReadingState } from '../lib/billing.ts';

const T0 = Date.UTC(2030, 0, 1, 9, 0); // milliseconds
const S0 = T0 / 1000; // the same, in the seconds of a webhook's `created`

/** Applies events in the given order, the way the store does. */
function apply(events: PresenceEvent[]): Presence[] {
  const m = new Map<string, Presence>();
  for (const e of events) {
    const u = presenceUpdate(e);
    m.set(u.sid, mergePresence(m.get(u.sid), u));
  }
  return [...m.values()];
}

const joined = (sid: string, identity: string, at: number): PresenceEvent => ({ type: 'participant.joined', created: S0 + at, sid, identity });
const left = (sid: string, identity: string, at: number, duration: number): PresenceEvent => ({
  type: 'participant.left',
  created: S0 + at,
  sid,
  identity,
  durationSeconds: duration,
});

// ---- billableMinutes: the rounding rule ----

test('less than FREE_SECONDS together costs nothing', () => {
  assert.equal(FREE_SECONDS, 30);
  for (const s of [0, 1, 15, 29]) assert.equal(billableMinutes(s, 30), 0, `${s} s`);
});

test('from FREE_SECONDS on, every started minute counts', () => {
  assert.equal(billableMinutes(30, 30), 1);
  assert.equal(billableMinutes(59, 30), 1);
  assert.equal(billableMinutes(60, 30), 1);
  assert.equal(billableMinutes(61, 30), 2);
  assert.equal(billableMinutes(120, 30), 2);
  assert.equal(billableMinutes(121, 30), 3);
  assert.equal(billableMinutes(599, 30), 10);
  assert.equal(billableMinutes(600, 30), 10);
});

test('never more than the minutes the client bought', () => {
  assert.equal(billableMinutes(600, 10), 10);
  assert.equal(billableMinutes(601, 10), 10);
  assert.equal(billableMinutes(3600 * 5, 10), 10);
});

test('nonsense seconds cost nothing', () => {
  assert.equal(billableMinutes(-5, 10), 0);
  assert.equal(billableMinutes(Number.NaN, 10), 0);
  assert.equal(billableMinutes(Number.POSITIVE_INFINITY, 10), 0);
});

test('the amount is minutes times the price, in the smallest unit', () => {
  assert.equal(amountFor(0, 150), 0);
  assert.equal(amountFor(7, 150), 1050);
  assert.equal(amountFor(10, 120), 1200); // jpy: 120 yen a minute
});

test('PRICE_PER_MINUTE must be a whole number from 1 to 100000', () => {
  assert.equal(parsePrice('150'), 150);
  assert.equal(parsePrice(' 99 '), 99);
  for (const bad of [undefined, '', '0', '-1', '1.5', 'abc', '1e3', '100001']) assert.equal(typeof parsePrice(bad), 'string', String(bad));
});

// ---- presence: counting time together from the webhooks ----

test('time together is the overlap of the two, not the time of either', () => {
  // The client is in from 0 to 400 s, the reader from 100 to 500 s.
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 100), left('pa_c', 'client', 400, 400), left('pa_r', 'reader', 500, 400)]);
  assert.equal(togetherSeconds(p, T0 + 3600_000), 300);
});

test('events in any order give the same result', () => {
  const events = [joined('pa_c', 'client', 0), joined('pa_r', 'reader', 100), left('pa_c', 'client', 400, 400), left('pa_r', 'reader', 500, 400)];
  const expected = togetherSeconds(apply(events), T0 + 3600_000);
  const orders = [
    [3, 2, 1, 0],
    [2, 0, 3, 1],
    [1, 3, 0, 2],
  ];
  for (const order of orders) assert.equal(togetherSeconds(apply(order.map((i) => events[i])), T0 + 3600_000), expected, String(order));
});

test('the same event twice changes nothing', () => {
  const once = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_r', 'reader', 200, 200)]);
  const twice = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), joined('pa_r', 'reader', 0), left('pa_r', 'reader', 200, 200), left('pa_r', 'reader', 200, 200)]);
  assert.deepEqual(twice, once);
  assert.equal(togetherSeconds(twice, T0 + 3600_000), 200);
});

test('a left whose joined has not arrived yet uses created minus durationSeconds', () => {
  const p = apply([joined('pa_r', 'reader', 0), left('pa_c', 'client', 300, 250)]);
  assert.deepEqual(presentIntervals(p, 'client', T0 + 3600_000), [[T0 + 50_000, T0 + 300_000]]);
  assert.equal(togetherSeconds(p, T0 + 3600_000), 250);
  // When the joined arrives, its own time counts.
  const later = apply([joined('pa_r', 'reader', 0), left('pa_c', 'client', 300, 250), joined('pa_c', 'client', 49)]);
  assert.equal(togetherSeconds(later, T0 + 3600_000), 251);
});

test('a connection that has not left counts until the cut', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 10)]);
  assert.equal(togetherSeconds(p, T0 + 70_000), 60);
  assert.equal(togetherSeconds(p, T0 + 10_000), 0);
  assert.equal(togetherSeconds(p, T0), 0);
});

test('time after the cut never counts, even from a late left', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_c', 'client', 900, 900), left('pa_r', 'reader', 905, 905)]);
  assert.equal(togetherSeconds(p, T0 + 600_000), 600);
});

test('a reconnect (a new sid while the old one is still there) is not counted twice', () => {
  const p = apply([
    joined('pa_r', 'reader', 0),
    joined('pa_c1', 'client', 0),
    // The client's network drops: a new connection joins before the old one is gone.
    joined('pa_c2', 'client', 100),
    left('pa_c1', 'client', 110, 110),
    left('pa_c2', 'client', 200, 100),
    left('pa_r', 'reader', 200, 200),
  ]);
  assert.deepEqual(presentIntervals(p, 'client', T0 + 3600_000), [[T0, T0 + 200_000]]);
  assert.equal(togetherSeconds(p, T0 + 3600_000), 200);
});

test('a gap while one side is away is not counted', () => {
  const p = apply([
    joined('pa_r', 'reader', 0),
    joined('pa_c1', 'client', 0),
    left('pa_c1', 'client', 100, 100),
    joined('pa_c2', 'client', 160),
    left('pa_c2', 'client', 260, 100),
    left('pa_r', 'reader', 300, 300),
  ]);
  assert.equal(togetherSeconds(p, T0 + 3600_000), 200);
});

test('other identities do not count', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_x', 'someone-else', 0)]);
  assert.equal(togetherSeconds(p, T0 + 600_000), 0);
});

test('everyoneLeft is true only when every connection has left', () => {
  assert.equal(everyoneLeft([]), false);
  assert.equal(everyoneLeft(apply([joined('pa_c', 'client', 0)])), false);
  assert.equal(everyoneLeft(apply([joined('pa_c', 'client', 0), left('pa_c', 'client', 5, 5)])), true);
  // A left that came before its joined still means that connection is gone.
  assert.equal(everyoneLeft(apply([left('pa_c', 'client', 5, 5)])), true);
});

// ---- decide: what happens to a reading next ----

function reading(over: Partial<ReadingState> = {}): ReadingState {
  return { status: 'authorized', maxMinutes: 10, pricePerMinute: 150, authorizedAt: T0, endedAt: null, billedMinutes: null, ...over };
}

test('nothing to do for readings that are not authorized', () => {
  for (const status of ['pending', 'expired', 'settling', 'charged', 'released']) assert.deepEqual(decide(reading({ status }), [], T0 + NO_SHOW_MS * 2), { kind: 'none' });
});

test('ends and closes the room when the minutes are used up', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0)]);
  assert.deepEqual(decide(reading(), p, T0 + 599_000), { kind: 'none' });
  assert.deepEqual(decide(reading(), p, T0 + 600_000), { kind: 'end', reason: 'limit', closeRoom: true });
});

test('ends a reading nobody joined after NO_SHOW_MS, without charging', () => {
  assert.deepEqual(decide(reading(), [], T0 + NO_SHOW_MS - 1), { kind: 'none' });
  assert.deepEqual(decide(reading(), [], T0 + NO_SHOW_MS), { kind: 'end', reason: 'no_show', closeRoom: false });
  assert.deepEqual(decide(reading({ endedAt: T0 + NO_SHOW_MS }), [], T0 + NO_SHOW_MS), { kind: 'none' });
  assert.deepEqual(decide(reading({ endedAt: T0 + NO_SHOW_MS }), [], T0 + NO_SHOW_MS + SETTLE_WAIT_MS), { kind: 'settle', minutes: 0, amount: 0 });
});

test('ended before any webhook arrived: waits SETTLE_WAIT_MS, then counts the late events', () => {
  // The reading was ended at 300 s, but no participant event had been delivered yet.
  const endedAt = T0 + 300_000;
  assert.deepEqual(decide(reading({ endedAt }), [], endedAt), { kind: 'none' });
  assert.deepEqual(decide(reading({ endedAt }), [], endedAt + SETTLE_WAIT_MS - 1), { kind: 'none' });
  // The events arrive within the wait: 300 s together -> 5 minutes.
  const late = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_c', 'client', 300, 300), left('pa_r', 'reader', 300, 300)]);
  assert.deepEqual(decide(reading({ endedAt }), late, endedAt + 5000), { kind: 'settle', minutes: 5, amount: 750 });
  // Nothing ever arrived: released after the wait.
  assert.deepEqual(decide(reading({ endedAt }), [], endedAt + SETTLE_WAIT_MS), { kind: 'settle', minutes: 0, amount: 0 });
});

test('ends when the room has been empty for EMPTY_END_MS', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_c', 'client', 125, 125), left('pa_r', 'reader', 130, 130)]);
  const lastLeft = T0 + 130_000;
  assert.deepEqual(decide(reading(), p, lastLeft + EMPTY_END_MS - 1), { kind: 'none' });
  assert.deepEqual(decide(reading(), p, lastLeft + EMPTY_END_MS), { kind: 'end', reason: 'empty', closeRoom: false });
});

test('one side waiting alone is not the end, until the overtime', () => {
  const p = apply([joined('pa_c', 'client', 0)]);
  assert.deepEqual(decide(reading(), p, T0 + 20 * 60_000), { kind: 'none' });
  assert.deepEqual(decide(reading(), p, T0 + 10 * 60_000 + OVERTIME_MS), { kind: 'end', reason: 'overtime', closeRoom: true });
});

test('after the end, waits for the last left events before charging', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_r', 'reader', 125, 125)]);
  const endedAt = T0 + 125_000;
  // The client's left has not arrived yet.
  assert.deepEqual(decide(reading({ endedAt }), p, endedAt + 1000), { kind: 'none' });
  // Once it has, the charge goes at once: 125 s -> 3 minutes.
  const all = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_r', 'reader', 125, 125), left('pa_c', 'client', 126, 126)]);
  assert.deepEqual(decide(reading({ endedAt }), all, endedAt + 1000), { kind: 'settle', minutes: 3, amount: 450 });
  // If it never arrives, the server charges after SETTLE_WAIT_MS, counting until the end.
  assert.deepEqual(decide(reading({ endedAt }), p, endedAt + SETTLE_WAIT_MS), { kind: 'settle', minutes: 3, amount: 450 });
});

test('the charge counts only until the end, and at most the minutes bought', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0)]);
  // Ended by the limit at 600 s; the room closed, and the left events say 612 s.
  const ended = reading({ endedAt: T0 + 600_000 });
  const late = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_c', 'client', 612, 612), left('pa_r', 'reader', 612, 612)]);
  assert.deepEqual(decide(ended, late, T0 + 613_000), { kind: 'settle', minutes: 10, amount: 1500 });
  assert.deepEqual(decide(ended, p, T0 + 600_000 + SETTLE_WAIT_MS), { kind: 'settle', minutes: 10, amount: 1500 });
});

test('a reading whose charge was decided before keeps those minutes', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_c', 'client', 300, 300), left('pa_r', 'reader', 300, 300)]);
  assert.deepEqual(decide(reading({ endedAt: T0 + 300_000, billedMinutes: 4 }), p, T0 + 400_000), { kind: 'settle', minutes: 4, amount: 600 });
});

test('a short hello costs nothing', () => {
  const p = apply([joined('pa_c', 'client', 0), joined('pa_r', 'reader', 0), left('pa_c', 'client', 20, 20), left('pa_r', 'reader', 21, 21)]);
  assert.deepEqual(decide(reading({ endedAt: T0 + 21_000 }), p, T0 + 22_000), { kind: 'settle', minutes: 0, amount: 0 });
});

test('tokens: only for an authorized reading that has not ended', () => {
  assert.equal(joinDecision({ status: 'pending', endedAt: null }), 'not_authorized');
  assert.equal(joinDecision({ status: 'expired', endedAt: null }), 'not_authorized');
  assert.equal(joinDecision({ status: 'authorized', endedAt: null }), 'ok');
  assert.equal(joinDecision({ status: 'authorized', endedAt: T0 }), 'ended');
  for (const status of ['settling', 'charged', 'released']) assert.equal(joinDecision({ status, endedAt: T0 }), 'ended');
});
