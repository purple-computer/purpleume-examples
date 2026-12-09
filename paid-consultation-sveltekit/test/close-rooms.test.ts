import assert from 'node:assert/strict';
import { test } from 'vitest';

import { closeEndedRooms } from '../src/lib/server/close-rooms.ts';
import { MemoryStore } from '../src/lib/server/memory-store.ts';

const T0 = Date.UTC(2030, 0, 1, 9, 0);

async function paidBooking(store: MemoryStore, id: string, startMin: number) {
  const start = T0 + startMin * 60_000;
  const end = start + 30 * 60_000;
  await store.addSlot({ id: `s-${id}`, start, end, price: 3000, bookingId: null });
  await store.hold(
    { id, slotId: `s-${id}`, start, end, price: 3000, status: 'pending', clientId: 'c', clientName: 'n', holdUntil: T0 + 1, checkoutSessionId: null, checkoutUrl: null, room: `room-${id}`, closed: false },
    T0,
  );
  await store.setCheckout(id, `cs_${id}`, 'u');
  await store.markPaid(id, `cs_${id}`, T0);
  return end;
}

test('closes the rooms of ended consultations once, and leaves the others', async () => {
  const store = new MemoryStore(() => T0);
  const end1 = await paidBooking(store, 'b1', 0);
  await paidBooking(store, 'b2', 60);
  const closed: string[] = [];
  const close = async (room: string) => void closed.push(room);
  assert.equal(await closeEndedRooms(store, close, end1 - 1), 0);
  assert.equal(await closeEndedRooms(store, close, end1), 1);
  assert.equal(await closeEndedRooms(store, close, end1 + 60_000), 0);
  assert.deepEqual(closed, ['room-b1']);
});

test('an empty room (not_found) counts as closed; another error is tried again next time', async () => {
  const store = new MemoryStore(() => T0);
  const end1 = await paidBooking(store, 'b1', 0);
  const end2 = await paidBooking(store, 'b2', 30);
  const notFound = Object.assign(new Error('room not found'), { code: 'not_found' });
  assert.equal(await closeEndedRooms(store, async () => { throw notFound; }, end1), 1);
  const errors = console.error;
  console.error = () => {};
  try {
    assert.equal(await closeEndedRooms(store, async () => { throw new Error('network'); }, end2), 0);
  } finally {
    console.error = errors;
  }
  assert.deepEqual((await store.dueToClose(end2)).map((b) => b.id), ['b2']);
});
