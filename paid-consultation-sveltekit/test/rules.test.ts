import assert from 'node:assert/strict';
import { test } from 'vitest';

import { JOIN_EARLY_MS, slotError, shouldClose, tokenDecision } from '../src/lib/server/rules.ts';

const start = Date.UTC(2030, 0, 1, 10, 0);
const end = start + 30 * 60_000;
const paid = { status: 'paid' as const, start, end };

test('no token for a booking that is not paid, whatever the time', () => {
  for (const status of ['pending', 'expired'] as const) {
    assert.deepEqual(tokenDecision({ ...paid, status }, start + 60_000), { ok: false, status: 403, error: 'not_paid' });
  }
});

test('no token earlier than five minutes before the start', () => {
  assert.deepEqual(tokenDecision(paid, start - JOIN_EARLY_MS - 1), { ok: false, status: 403, error: 'too_early' });
  assert.deepEqual(tokenDecision(paid, start - JOIN_EARLY_MS), { ok: true, ttl: 600 });
});

test('the token is ten minutes long, and never lasts past the end of the slot', () => {
  assert.deepEqual(tokenDecision(paid, start), { ok: true, ttl: 600 });
  assert.deepEqual(tokenDecision(paid, end - 300_000), { ok: true, ttl: 300 });
  assert.deepEqual(tokenDecision(paid, end - 60_500), { ok: true, ttl: 60 });
  for (const now of [start - 60_000, start, end - 300_000, end - 61_000]) {
    const d = tokenDecision(paid, now);
    assert.ok(d.ok && now + d.ttl * 1000 <= end, `token at ${now} outlives the slot`);
  }
});

test('no token in the last minute or after the end (purpleUMe needs at least 60 s)', () => {
  assert.deepEqual(tokenDecision(paid, end - 59_000), { ok: false, status: 409, error: 'ended' });
  assert.deepEqual(tokenDecision(paid, end), { ok: false, status: 409, error: 'ended' });
  assert.deepEqual(tokenDecision(paid, end + 3600_000), { ok: false, status: 409, error: 'ended' });
});

test('a room is closed once: paid, ended and not closed yet', () => {
  assert.equal(shouldClose({ status: 'paid', end, closed: false }, end), true);
  assert.equal(shouldClose({ status: 'paid', end, closed: false }, end - 1), false);
  assert.equal(shouldClose({ status: 'paid', end, closed: true }, end + 1), false);
  assert.equal(shouldClose({ status: 'pending', end, closed: false }, end + 1), false);
});

test('slot checks: future, within 90 days, 15 to 120 minutes, a price Stripe accepts', () => {
  const now = start - 24 * 3600_000;
  assert.equal(slotError({ start, minutes: 30, price: 3000 }, now), null);
  assert.match(slotError({ start: now, minutes: 30, price: 3000 }, now)!, /future/);
  assert.match(slotError({ start: NaN, minutes: 30, price: 3000 }, now)!, /future/);
  assert.match(slotError({ start: now + 91 * 24 * 3600_000, minutes: 30, price: 3000 }, now)!, /90 days/);
  assert.match(slotError({ start, minutes: 10, price: 3000 }, now)!, /minutes/);
  assert.match(slotError({ start, minutes: 30.5, price: 3000 }, now)!, /minutes/);
  assert.match(slotError({ start, minutes: 30, price: 49 }, now)!, /price/);
});
