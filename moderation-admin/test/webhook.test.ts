import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { MemoryStore } from '../lib/memory-store';
import { FEED_SIZE } from '../lib/store';
import { handlePurpleumeWebhook } from '../lib/webhook';

// A made-up signing secret. Deliveries are signed with the server SDK's
// signWebhook, the way purpleUMe signs real ones, in the shape of the
// webhooks documentation.
const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
const at = new Date(S0 * 1000);

function envelope(id: string, type: string, data: object, created = S0) {
  return { id, type, created, region: 'global', project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE', apiVersion: '2026-11-15', data };
}

const flagged = (id: string, created = S0) =>
  envelope(
    id,
    'moderation.flagged',
    {
      incidentId: `inc_${id}`,
      room: { name: 'e2e-room', sid: 'rm_1' },
      participant: { sid: 'pa_1', identity: 'user-42' },
      track: { sid: 'tr_1', kind: 'video', source: 'camera' },
      category: 'sexual',
      score: 0.93,
      action: 'block',
      processedIn: 'global',
    },
    created,
  );

function delivery(event: object, secret = SECRET, signedAt = S0) {
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, signedAt), 'Purpleume-Event-Id': (event as { id: string }).id }) };
}

test('moderation.flagged goes into the feed once, however often it is delivered', async () => {
  const store = new MemoryStore();
  const { body, headers } = delivery(flagged('evt_1'));
  assert.deepEqual(await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at }), { status: 200, note: 'added' });
  assert.deepEqual(await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at }), { status: 200, note: 'duplicate' });
  const feed = await store.feed();
  assert.equal(feed.length, 1);
  assert.deepEqual(feed[0], { kind: 'flagged', id: 'evt_1', at: S0 * 1000, incidentId: 'inc_evt_1', room: 'e2e-room', identity: 'user-42', category: 'sexual', action: 'block', score: 0.93 });
});

test('moderation.paused and moderation.resumed go into the feed, newest first', async () => {
  const store = new MemoryStore();
  const paused = envelope('evt_p', 'moderation.paused', { account: 'acc_1', reason: 'quota', room: null, resumesAt: '2030-02-01T00:00:00Z', usedMinutes: 60, limitMinutes: 60 }, S0);
  const resumed = envelope('evt_r', 'moderation.resumed', { account: 'acc_1', reason: 'quota', room: { name: 'e2e-room', sid: 'rm_1' } }, S0 + 10);
  // Delivered out of order.
  for (const e of [resumed, paused]) {
    const { body, headers } = delivery(e);
    await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at });
  }
  assert.deepEqual(
    (await store.feed()).map((i) => [i.kind, i.id]),
    [
      ['resumed', 'evt_r'],
      ['paused', 'evt_p'],
    ],
  );
});

test('a wrong secret, a changed body, an old signature or no signature is refused with 400', async () => {
  const store = new MemoryStore();
  const other = delivery(flagged('evt_1'), 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handlePurpleumeWebhook(other.body, other.headers, SECRET, store, { now: at })).status, 400);
  const good = delivery(flagged('evt_1'));
  assert.equal((await handlePurpleumeWebhook(good.body.replace('user-42', 'user-43'), good.headers, SECRET, store, { now: at })).status, 400);
  const old = delivery(flagged('evt_1'), SECRET, S0 - 3600);
  assert.equal((await handlePurpleumeWebhook(old.body, old.headers, SECRET, store, { now: at })).status, 400);
  assert.equal((await handlePurpleumeWebhook(good.body, new Headers(), SECRET, store, { now: at })).status, 400);
  assert.deepEqual(await store.feed(), []);
});

test('other event types, also ones added later, are accepted and ignored', async () => {
  const store = new MemoryStore();
  for (const type of ['participant.joined', 'room.finished', 'something.new']) {
    const { body, headers } = delivery(envelope(`evt_${type}`, type, { room: { name: 'x', sid: 'rm' } }));
    assert.deepEqual(await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at }), { status: 200, note: 'ignored' });
  }
  assert.deepEqual(await store.feed(), []);
});

test('the feed keeps the newest FEED_SIZE events', async () => {
  const store = new MemoryStore();
  for (let i = 0; i < FEED_SIZE + 5; i++) {
    const { body, headers } = delivery(flagged(`evt_${i}`, S0 + i));
    await handlePurpleumeWebhook(body, headers, SECRET, store, { now: at });
  }
  const feed = await store.feed();
  assert.equal(feed.length, FEED_SIZE);
  assert.equal(feed[0].id, `evt_${FEED_SIZE + 4}`);
  assert.equal(feed[FEED_SIZE - 1].id, 'evt_5');
});
