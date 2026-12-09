import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { attendee, freshKv, request, staff } from './helpers';
import { handleWebhook } from '../lib/visits';
import { GET } from '../app/api/visits/route';

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
const now = new Date((S0 + 10) * 1000);
let n = 0;

function delivery(type: string, room: string, identity: string, secret = SECRET) {
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created: S0,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name: 'Ann' } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('booth visits are counted once per delivery, with unique visitors; staff and the stage are not counted', async () => {
  const store = freshKv();
  const first = delivery('participant.joined', 'devconf-test-booth-datapipe', 'attendee-a1');
  assert.equal((await handleWebhook(first.body, first.headers, SECRET, store, now)).note, 'visit');
  assert.equal((await handleWebhook(first.body, first.headers, SECRET, store, now)).note, 'duplicate');
  const again = delivery('participant.joined', 'devconf-test-booth-datapipe', 'attendee-a1');
  assert.equal((await handleWebhook(again.body, again.headers, SECRET, store, now)).note, 'visit');
  const other = delivery('participant.joined', 'devconf-test-booth-datapipe', 'attendee-a2');
  await handleWebhook(other.body, other.headers, SECRET, store, now);
  for (const d of [delivery('participant.joined', 'devconf-test-booth-datapipe', 'staff-t1'), delivery('participant.joined', 'devconf-test-stage', 'attendee-a1'), delivery('participant.left', 'devconf-test-booth-datapipe', 'attendee-a1')]) {
    assert.equal((await handleWebhook(d.body, d.headers, SECRET, store, now)).note, 'ignored');
  }

  const res = await GET(request('/api/visits', staff, undefined, 'GET'));
  const datapipe = (await res.json()).booths.find((b: { id: string }) => b.id === 'datapipe');
  assert.deepEqual(datapipe, { id: 'datapipe', sponsor: 'Datapipe', visits: 3, unique: 2 });
  assert.equal((await GET(request('/api/visits', attendee, undefined, 'GET'))).status, 403);
});

test('a wrong secret or a changed body is refused', async () => {
  const store = freshKv();
  const bad = delivery('participant.joined', 'devconf-test-booth-datapipe', 'attendee-a1', 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, store, now)).status, 400);
  const good = delivery('participant.joined', 'devconf-test-booth-datapipe', 'attendee-a1');
  assert.equal((await handleWebhook(good.body.replace('attendee-a1', 'attendee-a9'), good.headers, SECRET, store, now)).status, 400);
  assert.equal(await store.get('visits:datapipe'), null);
});
