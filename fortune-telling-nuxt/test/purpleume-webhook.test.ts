import assert from 'node:assert/strict';
import { test } from 'vitest';
import { signWebhook } from '@purpleume/server';

import { togetherSeconds } from '../server/lib/billing';
import { MemoryStore } from '../server/lib/memory-store';
import { handlePurpleumeWebhook } from '../server/lib/purpleume-webhook';
import { pendingReading, READING_ID, T0 } from './helpers';

// A made-up signing secret. The deliveries below are signed with the server
// SDK's signWebhook, the way purpleUMe signs real ones, and have the shape
// of the events in the webhooks documentation.
const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = T0 / 1000;
const ROOM = `reading-${READING_ID}`;

let n = 0;
function participantEvent(type: 'participant.joined' | 'participant.left', identity: string, sid: string, at: number, extra: Record<string, unknown> = {}) {
  return {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created: S0 + at,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: ROOM, sid: 'rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE' }, participant: { sid, identity, name: identity }, ...extra },
  };
}

function delivery(event: object, secret = SECRET, signedAt = S0 + 1000) {
  const body = JSON.stringify(event);
  const headers = new Headers({
    'content-type': 'application/json',
    'Purpleume-Signature': signWebhook(body, secret, signedAt),
    'Purpleume-Event-Id': (event as { id: string }).id,
  });
  return { body, headers };
}

const at = new Date((S0 + 1000) * 1000);

async function setup() {
  const store = new MemoryStore(() => T0);
  await store.create(pendingReading());
  await store.authorize(READING_ID, 'pi_1', T0);
  return store;
}

test('joined and left events count the time together', async () => {
  const store = await setup();
  const events = [
    participantEvent('participant.joined', 'client', 'pa_c', 0),
    participantEvent('participant.joined', 'reader', 'pa_r', 30),
    participantEvent('participant.left', 'client', 'pa_c', 330, { reason: 'left', durationSeconds: 330 }),
    participantEvent('participant.left', 'reader', 'pa_r', 335, { reason: 'left', durationSeconds: 305 }),
  ];
  for (const e of events) {
    const { body, headers } = delivery(e);
    assert.equal((await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at })).status, 200);
  }
  assert.equal(togetherSeconds(await store.presences(READING_ID), T0 + 3600_000), 300);
});

test('a repeated delivery (same event id) is skipped', async () => {
  const store = await setup();
  const { body, headers } = delivery(participantEvent('participant.joined', 'client', 'pa_c', 0));
  assert.equal((await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at })).note, 'joined');
  assert.equal((await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at })).note, 'duplicate');
  assert.equal((await store.presences(READING_ID)).length, 1);
});

test('a left that arrives before its joined is counted the same', async () => {
  const store = await setup();
  const events = [
    participantEvent('participant.left', 'reader', 'pa_r', 400, { reason: 'left', durationSeconds: 400 }),
    participantEvent('participant.left', 'client', 'pa_c', 400, { reason: 'room_closed', durationSeconds: 300 }),
    participantEvent('participant.joined', 'client', 'pa_c', 100),
    participantEvent('participant.joined', 'reader', 'pa_r', 0),
  ];
  for (const e of events) {
    const { body, headers } = delivery(e);
    await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at });
  }
  assert.equal(togetherSeconds(await store.presences(READING_ID), T0 + 3600_000), 300);
});

test('a wrong secret, a changed body, an old signature or no signature is refused with 400', async () => {
  const store = await setup();
  const event = participantEvent('participant.joined', 'client', 'pa_c', 0);
  const other = delivery(event, 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handlePurpleumeWebhook(other.body, other.headers, SECRET, store, { now: at })).status, 400);
  const good = delivery(event);
  assert.equal((await handlePurpleumeWebhook(good.body.replace('"client"', '"reader"'), good.headers, SECRET, store, { now: at })).status, 400);
  const old = delivery(event, SECRET, S0 + 1000 - 3600);
  assert.equal((await handlePurpleumeWebhook(old.body, old.headers, SECRET, store, { now: at })).status, 400);
  const bare = new Headers({ 'content-type': 'application/json' });
  assert.equal((await handlePurpleumeWebhook(good.body, bare, SECRET, store, { now: at })).status, 400);
  assert.deepEqual(await store.presences(READING_ID), []);
});

test('other rooms, other identities and unknown readings are ignored', async () => {
  const store = await setup();
  const otherRoom = participantEvent('participant.joined', 'client', 'pa_x', 0);
  otherRoom.data.room.name = 'standup';
  const stranger = participantEvent('participant.joined', 'someone', 'pa_y', 0);
  const unknown = participantEvent('participant.joined', 'client', 'pa_z', 0);
  unknown.data.room.name = 'reading-11111111-2222-3333-4444-555555555555';
  for (const e of [otherRoom, stranger, unknown]) {
    const { body, headers } = delivery(e);
    assert.deepEqual(await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at }), { status: 200, note: 'ignored' });
  }
  assert.deepEqual(await store.presences(READING_ID), []);
});

test('event types it does not use, and types added later, are accepted', async () => {
  const store = await setup();
  for (const type of ['room.started', 'moderation.flagged', 'something.new']) {
    const { body, headers } = delivery({ ...participantEvent('participant.joined', 'client', 'pa_c', 0), type });
    assert.deepEqual(await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at }), { status: 200, note: 'ignored' });
  }
});
