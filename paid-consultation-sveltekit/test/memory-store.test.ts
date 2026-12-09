import assert from 'node:assert/strict';
import { test } from 'vitest';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { HOLD_MS } from '../src/lib/server/rules.ts';
import type { Booking, Slot } from '../src/lib/server/store.ts';

const T0 = Date.UTC(2030, 0, 1, 9, 0);
const slot = (id: string, startMin = 60, minutes = 30): Slot => ({ id, start: T0 + startMin * 60_000, end: T0 + (startMin + minutes) * 60_000, price: 3000, bookingId: null });
const booking = (id: string, s: Slot, now = T0): Booking => ({
  id,
  slotId: s.id,
  start: s.start,
  end: s.end,
  price: s.price,
  status: 'pending',
  clientId: `c-${id}`,
  clientName: id,
  holdUntil: now + HOLD_MS,
  checkoutSessionId: null,
  checkoutUrl: null,
  room: `room-${id}`,
  closed: false,
});

test('slots that overlap are refused; touching ones are fine', async () => {
  const s = new MemoryStore(() => T0);
  assert.equal(await s.addSlot(slot('a', 60)), 'ok');
  assert.equal(await s.addSlot(slot('b', 75)), 'overlap');
  assert.equal(await s.addSlot(slot('c', 90)), 'ok');
  assert.equal(await s.addSlot(slot('d', 30)), 'ok');
  assert.deepEqual((await s.slots(T0)).map((x) => x.slot.id), ['d', 'a', 'c']);
});

test('one slot, two clients: the first holds it, the second is refused', async () => {
  const s = new MemoryStore(() => T0);
  const a = slot('a');
  await s.addSlot(a);
  assert.equal(await s.hold(booking('b1', a), T0), 'ok');
  assert.equal(await s.hold(booking('b2', a), T0), 'taken');
  assert.equal(await s.hold(booking('b3', slot('nope')), T0), 'missing');
});

test('a hold that ran out lets the next client take the slot, and the late payment conflicts', async () => {
  const s = new MemoryStore(() => T0);
  const a = slot('a');
  await s.addSlot(a);
  await s.hold(booking('b1', a), T0);
  await s.setCheckout('b1', 'cs_1', 'https://checkout.example/1');
  const later = T0 + HOLD_MS + 1;
  assert.equal(await s.hold(booking('b2', a, later), later), 'ok');
  await s.setCheckout('b2', 'cs_2', 'https://checkout.example/2');
  assert.equal(await s.markPaid('b2', 'cs_2', later), 'paid');
  assert.equal(await s.markPaid('b1', 'cs_1', later), 'conflict');
  assert.equal((await s.booking('b1'))!.status, 'pending');
});

test('paid only with the matching Checkout Session, and paying twice changes nothing', async () => {
  const s = new MemoryStore(() => T0);
  const a = slot('a');
  await s.addSlot(a);
  await s.hold(booking('b1', a), T0);
  assert.equal(await s.markPaid('b1', 'cs_1', T0), 'missing'); // no session yet
  await s.setCheckout('b1', 'cs_1', 'https://checkout.example/1');
  assert.equal(await s.markPaid('b1', 'cs_other', T0), 'missing');
  assert.equal(await s.markPaid('b1', '', T0), 'missing');
  assert.equal(await s.markPaid('nope', 'cs_1', T0), 'missing');
  assert.equal(await s.markPaid('b1', 'cs_1', T0), 'paid');
  assert.equal(await s.markPaid('b1', 'cs_1', T0), 'already');
  assert.equal((await s.booking('b1'))!.status, 'paid');
  // A paid slot is never free again, even long after the hold.
  assert.equal(await s.hold(booking('b2', a), T0 + 10 * HOLD_MS), 'taken');
  assert.equal(await s.deleteSlot('a', T0), 'booked');
});

test('an expired Checkout Session frees the slot; a paid booking is never released', async () => {
  const s = new MemoryStore(() => T0);
  const a = slot('a');
  const b = slot('b', 120);
  await s.addSlot(a);
  await s.addSlot(b);
  await s.hold(booking('b1', a), T0);
  await s.setCheckout('b1', 'cs_1', 'u');
  await s.release('b1', 'cs_1');
  assert.equal((await s.booking('b1'))!.status, 'expired');
  assert.equal((await s.slots(T0))[0].slot.bookingId, null);
  assert.equal(await s.hold(booking('b2', a), T0), 'ok');

  await s.hold(booking('b3', b), T0);
  await s.setCheckout('b3', 'cs_3', 'u');
  await s.markPaid('b3', 'cs_3', T0);
  await s.release('b3', 'cs_3');
  assert.equal((await s.booking('b3'))!.status, 'paid');
});

test('a booking whose Checkout Session could not be created is released without a session id', async () => {
  const s = new MemoryStore(() => T0);
  const a = slot('a');
  await s.addSlot(a);
  await s.hold(booking('b1', a), T0);
  await s.release('b1', null);
  assert.equal(await s.hold(booking('b2', a), T0), 'ok');
});

test('rooms to close: paid bookings that ended, until marked closed', async () => {
  const s = new MemoryStore(() => T0);
  const a = slot('a');
  const b = slot('b', 120);
  await s.addSlot(a);
  await s.addSlot(b);
  for (const [id, sl] of [['b1', a], ['b2', b]] as const) {
    await s.hold(booking(id, sl), T0);
    await s.setCheckout(id, `cs_${id}`, 'u');
  }
  await s.markPaid('b1', 'cs_b1', T0);
  assert.deepEqual(await s.dueToClose(a.end - 1), []);
  assert.deepEqual((await s.dueToClose(a.end)).map((x) => x.id), ['b1']);
  // b2 was never paid: nothing to close.
  assert.deepEqual((await s.dueToClose(b.end + 1)).map((x) => x.id), ['b1']);
  await s.markClosed('b1');
  assert.deepEqual(await s.dueToClose(b.end + 1), []);
});

test('remembered keys expire; rate limits reset after the window', async () => {
  let now = T0;
  const s = new MemoryStore(() => now);
  await s.remember('k', 10);
  assert.equal(await s.seen('k'), true);
  assert.equal(await s.seen('other'), false);
  now += 11_000;
  assert.equal(await s.seen('k'), false);
  for (let i = 0; i < 3; i++) assert.equal(await s.hit('h', 3, 60), true);
  assert.equal(await s.hit('h', 3, 60), false);
  now += 61_000;
  assert.equal(await s.hit('h', 3, 60), true);
});
