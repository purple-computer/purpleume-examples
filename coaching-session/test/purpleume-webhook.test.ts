import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signWebhook } from '@purpleume/server';

import { MemoryStore } from '../lib/memory-store';
import { handlePurpleumeWebhook } from '../lib/purpleume-webhook';
import { bookingOfRoom, roomOf } from '../lib/store';
import type { Booking } from '../lib/store';

const SECRET = 'whsec_test_secret';
const NOW = new Date(Date.UTC(2030, 0, 1, 9, 5));
const ID = '0b7c6b6e-3f5d-4c55-9d0c-2b8f0f6f7a11';

async function storeWithBooking(): Promise<MemoryStore> {
  const s = new MemoryStore(() => NOW.getTime());
  await s.addSlot({ id: 's1', start: NOW.getTime(), end: NOW.getTime() + 1_800_000, price: 3000, bookingId: null });
  const b: Booking = {
    id: ID,
    slotId: 's1',
    start: NOW.getTime(),
    end: NOW.getTime() + 1_800_000,
    price: 3000,
    status: 'paid',
    clientId: 'c-x',
    clientName: 'Kim',
    holdUntil: 0,
    checkoutSessionId: 'cs_1',
    checkoutUrl: null,
    room: roomOf(ID),
    closed: false,
  };
  await s.hold(b, 0);
  return s;
}

function delivery(id: string, type: string, identity: string, room = roomOf(ID), at = NOW) {
  const body = JSON.stringify({
    id,
    type,
    created: Math.floor(at.getTime() / 1000),
    region: 'sjc',
    project: 'prj_1',
    apiVersion: '2026-11-01',
    data: { room: { name: room, sid: 'RM_1' }, participant: { sid: `PA_${identity}`, identity } },
  });
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, SECRET, at) }) };
}

test('room names lead back to the booking', () => {
  assert.equal(bookingOfRoom(roomOf(ID)), ID);
  assert.equal(bookingOfRoom('lobby'), null);
  assert.equal(bookingOfRoom(`coaching-${ID}x`), null);
});

test('a signed participant.joined is recorded for the booking, once', async () => {
  const s = await storeWithBooking();
  const d = delivery('evt_1', 'participant.joined', 'client');
  assert.deepEqual(await handlePurpleumeWebhook(d.body, d.headers, SECRET, s, NOW), { status: 200, note: 'client joined' });
  assert.equal((await handlePurpleumeWebhook(d.body, d.headers, SECRET, s, NOW)).note, 'duplicate');
  assert.deepEqual(await s.presence(ID), [{ who: 'client', kind: 'joined', sid: 'PA_client', at: NOW.getTime() }]);
});

test('a wrong signature or a changed body is refused with 400 and records nothing', async () => {
  const s = await storeWithBooking();
  const d = delivery('evt_2', 'participant.left', 'coach');
  assert.equal((await handlePurpleumeWebhook(d.body, d.headers, 'whsec_other', s, NOW)).status, 400);
  assert.equal((await handlePurpleumeWebhook(d.body.replace('coach', 'client'), d.headers, SECRET, s, NOW)).status, 400);
  assert.equal((await handlePurpleumeWebhook(d.body, new Headers(), SECRET, s, NOW)).status, 400);
  assert.deepEqual(await s.presence(ID), []);
});

test('a signature older than five minutes is refused', async () => {
  const s = await storeWithBooking();
  const d = delivery('evt_3', 'participant.joined', 'coach', roomOf(ID), new Date(NOW.getTime() - 6 * 60_000));
  assert.equal((await handlePurpleumeWebhook(d.body, d.headers, SECRET, s, NOW)).status, 400);
});

test('other rooms, other identities and other event types are accepted and ignored', async () => {
  const s = await storeWithBooking();
  for (const d of [
    delivery('evt_4', 'participant.joined', 'client', 'lobby'),
    delivery('evt_5', 'participant.joined', 'someone-else'),
    delivery('evt_6', 'participant.joined', 'client', roomOf('11111111-1111-1111-1111-111111111111')),
    delivery('evt_7', 'room.started', 'client'),
  ]) {
    assert.deepEqual(await handlePurpleumeWebhook(d.body, d.headers, SECRET, s, NOW), { status: 200, note: 'ignored' });
  }
  assert.deepEqual(await s.presence(ID), []);
});
