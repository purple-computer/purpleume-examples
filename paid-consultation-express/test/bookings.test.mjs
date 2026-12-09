import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Bookings, HOLD_MS, JOIN_EARLY_MS, MIN_TOKEN_TTL_SECONDS, TOKEN_TTL_SECONDS, publicSlots, slotError, tokenDecision } from '../bookings.mjs';

const now = Date.UTC(2026, 11, 1, 9);

test('slot rules: future start, 15 to 120 minutes, a price Stripe accepts', () => {
  assert.equal(slotError({ start: now + 3600_000, minutes: 30, price: 3000 }, now), null);
  assert.match(slotError({ start: now, minutes: 30, price: 3000 }, now), /future/);
  assert.match(slotError({ start: now + 100 * 24 * 3600_000, minutes: 30, price: 3000 }, now), /90 days/);
  assert.match(slotError({ start: now + 3600_000, minutes: 10, price: 3000 }, now), /length/);
  assert.match(slotError({ start: now + 3600_000, minutes: 30, price: 49 }, now), /price/);
});

test('the token window: paid only, from five minutes early, never past the end', () => {
  const b = { status: 'paid', start: now + 600_000, end: now + 600_000 + 30 * 60_000 };
  assert.deepEqual(tokenDecision({ ...b, status: 'pending' }, now), { ok: false, status: 403, error: 'not_paid' });
  assert.deepEqual(tokenDecision(b, b.start - JOIN_EARLY_MS - 1), { ok: false, status: 403, error: 'too_early' });
  assert.deepEqual(tokenDecision(b, b.start - JOIN_EARLY_MS), { ok: true, ttl: TOKEN_TTL_SECONDS });
  assert.deepEqual(tokenDecision(b, b.end - 300_000), { ok: true, ttl: 300 });
  assert.deepEqual(tokenDecision(b, b.end - (MIN_TOKEN_TTL_SECONDS - 1) * 1000), { ok: false, status: 409, error: 'ended' });
});

test('a held slot is free again when the hold runs out unpaid', () => {
  const s = new Bookings();
  const slot = s.addSlot({ start: now + 3 * 3600_000, minutes: 30, price: 3000 });
  const a = s.hold(slot.id, 'c-a', 'Ada', now);
  assert.equal(a.status, 'pending');
  assert.equal(s.hold(slot.id, 'c-b', 'Bob', now + 1000), 'taken');
  assert.equal(publicSlots(s.slots(now), 'usd', now).length, 0);
  const later = now + HOLD_MS + 1;
  assert.equal(publicSlots(s.slots(later), 'usd', later).length, 1);
  const b = s.hold(slot.id, 'c-b', 'Bob', later);
  s.setCheckout(b.id, 'cs_b', 'https://x');
  assert.equal(s.markPaid(b.id, 'cs_b', later), 'paid');
  // The first client pays too late: someone else owns the slot.
  s.setCheckout(a.id, 'cs_a', 'https://x');
  assert.equal(s.markPaid(a.id, 'cs_a', later), 'conflict');
  assert.equal(s.deleteSlot(slot.id, later), 'booked');
});

test('Stripe event ids are remembered, and forgotten when applying failed', () => {
  const s = new Bookings();
  assert.equal(s.firstTime('evt_1', now), true);
  assert.equal(s.firstTime('evt_1', now), false);
  s.forget('evt_1');
  assert.equal(s.firstTime('evt_1', now), true);
  assert.equal(s.firstTime('evt_1', now + 8 * 24 * 3600_000), true, 'after a week');
});
