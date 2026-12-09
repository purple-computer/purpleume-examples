import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MemoryStore } from '../lib/memory-store';
import { HOLD_MS, newTicket } from '../lib/store';

const T0 = Date.UTC(2030, 0, 1, 9, 0);

test('tickets are sold up to the capacity, counting the seats held in checkout', async () => {
  const s = new MemoryStore(() => T0);
  assert.equal(await s.reserve(newTicket(T0), 2, T0), 'ok');
  assert.equal(await s.reserve(newTicket(T0), 2, T0), 'ok');
  assert.equal(await s.reserve(newTicket(T0), 2, T0), 'sold_out');
  // The holds run out: the seats are free again.
  assert.equal(await s.reserve(newTicket(T0 + HOLD_MS), 2, T0 + HOLD_MS), 'ok');
});

test('a ticket is paid only for its own Checkout Session, and once', async () => {
  const s = new MemoryStore(() => T0);
  const t = newTicket(T0);
  await s.reserve(t, 5, T0);
  await s.setCheckout(t.id, 'cs_1');
  assert.equal(await s.markPaid(t.id, 'cs_other', 'pi_1'), 'missing');
  assert.equal(await s.markPaid(t.id, 'cs_1', 'pi_1'), 'paid');
  assert.equal(await s.markPaid(t.id, 'cs_1', 'pi_1'), 'already');
  assert.equal((await s.ticket(t.id))!.status, 'paid');
  assert.deepEqual(await s.counts(T0), { paid: 1, held: 0 });
});

test('an expired checkout frees the seat; a paid ticket is not expired', async () => {
  const s = new MemoryStore(() => T0);
  const a = newTicket(T0);
  const b = newTicket(T0);
  await s.reserve(a, 5, T0);
  await s.reserve(b, 5, T0);
  await s.setCheckout(a.id, 'cs_a');
  await s.setCheckout(b.id, 'cs_b');
  await s.markPaid(b.id, 'cs_b', 'pi_b');
  await s.expire(a.id, 'cs_a');
  await s.expire(b.id, 'cs_b');
  assert.equal((await s.ticket(a.id))!.status, 'expired');
  assert.equal((await s.ticket(b.id))!.status, 'paid');
  assert.deepEqual(await s.counts(T0), { paid: 1, held: 0 });
});

test('a refund finds the ticket by its PaymentIntent and frees the seat', async () => {
  const s = new MemoryStore(() => T0);
  const t = newTicket(T0);
  await s.reserve(t, 1, T0);
  await s.setCheckout(t.id, 'cs_1');
  await s.markPaid(t.id, 'cs_1', 'pi_1');
  assert.equal(await s.refund('pi_unknown'), null);
  assert.equal((await s.refund('pi_1'))!.identity, t.identity);
  assert.equal((await s.ticket(t.id))!.status, 'refunded');
  assert.deepEqual(await s.counts(T0), { paid: 0, held: 0 });
  // Repeated: the ticket comes back again, so its viewer is removed again.
  assert.equal((await s.refund('pi_1'))!.id, t.id);
});

test('the identity in the room is not the ticket id', () => {
  const t = newTicket(T0);
  assert.match(t.identity, /^viewer-[0-9a-f-]{13}$/);
  assert.ok(!t.id.startsWith(t.identity.slice(7)));
});
