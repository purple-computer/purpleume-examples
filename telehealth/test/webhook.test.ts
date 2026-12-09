import './helpers';

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { MemoryKv } from '../lib/kv';
import { createVisit, getVisit } from '../lib/visits';
import { handleWebhook } from '../lib/webhook';

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = Math.floor(Date.now() / 1000);

let n = 0;
function delivery(type: string, room: string, secret = SECRET) {
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created: S0,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('room.started and room.finished are noted on the visit once; a wrong signature is refused', async () => {
  const kv = new MemoryKv();
  const v = await createVisit(kv, Date.now());
  const now = new Date(S0 * 1000);
  const forged = delivery('room.started', `visit-${v.id}`, 'whsec_' + 'evil'.repeat(8));
  assert.equal((await handleWebhook(forged.body, forged.headers, SECRET, kv, now)).status, 400);
  const changed = delivery('room.started', `visit-${v.id}`);
  assert.equal((await handleWebhook(changed.body.replace('global', 'other'), changed.headers, SECRET, kv, now)).status, 400);

  const started = delivery('room.started', `visit-${v.id}`);
  assert.deepEqual(await handleWebhook(started.body, started.headers, SECRET, kv, now), { status: 200, note: 'room.started' });
  assert.equal((await getVisit(kv, v.id))!.roomStartedAt, S0 * 1000);
  assert.equal((await handleWebhook(started.body, started.headers, SECRET, kv, now)).note, 'duplicate');
  const finished = delivery('room.finished', `visit-${v.id}`);
  assert.equal((await handleWebhook(finished.body, finished.headers, SECRET, kv, now)).note, 'room.finished');
  assert.equal((await getVisit(kv, v.id))!.roomFinishedAt, S0 * 1000);

  // Rooms this app did not name are accepted and ignored.
  const other = delivery('room.started', 'lobby');
  assert.deepEqual(await handleWebhook(other.body, other.headers, SECRET, kv, now), { status: 200, note: 'ignored' });
});
