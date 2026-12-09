import assert from 'node:assert/strict';
import { test } from 'node:test';

import { attendance, NO_SHOW_AFTER_MS } from '../lib/attendance';
import type { Presence } from '../lib/store';

const T0 = Date.UTC(2030, 0, 1, 9, 0);
const MIN = 60_000;
const slot = { start: T0, end: T0 + 30 * MIN };
const p = (who: 'coach' | 'client', kind: 'joined' | 'left', sid: string, min: number): Presence => ({ who, kind, sid, at: T0 + min * MIN });

test('both on time: time in the room, time together, who is still here', () => {
  const events = [p('coach', 'joined', 'A', -2), p('client', 'joined', 'B', 1), p('client', 'left', 'B', 21)];
  const a = attendance(events, slot, T0 + 25 * MIN);
  assert.equal(a.coach.arrival, 'on_time');
  assert.equal(a.coach.here, true);
  assert.equal(a.coach.ms, 27 * MIN);
  assert.equal(a.client.arrival, 'on_time');
  assert.equal(a.client.here, false);
  assert.equal(a.client.lastLeft, T0 + 21 * MIN);
  assert.equal(a.client.ms, 20 * MIN);
  assert.equal(a.togetherMs, 20 * MIN);
});

test('a reconnect counts once, even when the new connection is reported before the old one left', () => {
  const events = [p('client', 'joined', 'B1', 0), p('client', 'joined', 'B2', 10), p('client', 'left', 'B1', 11), p('client', 'left', 'B2', 20)];
  const a = attendance(events, slot, T0 + 40 * MIN);
  assert.equal(a.client.ms, 20 * MIN);
  assert.equal(a.client.here, false);
});

test('deliveries out of order or twice change nothing', () => {
  const inOrder = [p('coach', 'joined', 'A', 0), p('coach', 'left', 'A', 15)];
  const shuffled = [p('coach', 'left', 'A', 15), p('coach', 'joined', 'A', 0), p('coach', 'joined', 'A', 0), p('coach', 'left', 'A', 15)];
  assert.deepEqual(attendance(shuffled, slot, T0 + 40 * MIN), attendance(inOrder, slot, T0 + 40 * MIN));
});

test('a connection never reported as left counts until now, and never past the end of the slot', () => {
  const events = [p('coach', 'joined', 'A', 0)];
  assert.equal(attendance(events, slot, T0 + 10 * MIN).coach.ms, 10 * MIN);
  assert.equal(attendance(events, slot, T0 + 90 * MIN).coach.ms, 30 * MIN);
});

test('no-show only after the grace period; joining after it is late', () => {
  assert.equal(attendance([], slot, T0 + NO_SHOW_AFTER_MS - 1).client.arrival, 'waiting');
  assert.equal(attendance([], slot, T0 + NO_SHOW_AFTER_MS).client.arrival, 'no_show');
  const late = attendance([p('client', 'joined', 'B', 12)], slot, T0 + 20 * MIN);
  assert.equal(late.client.arrival, 'late');
  assert.equal(late.togetherMs, 0);
});
