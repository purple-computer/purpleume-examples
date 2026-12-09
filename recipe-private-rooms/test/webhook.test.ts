import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { freshKv } from './helpers';
import { handleWebhook, type Attendance } from '../lib/webhook';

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
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name: 'Bo' } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('joins and leaves of a group room go into its attendance, once per event', async () => {
  const kv = freshKv();
  const d = delivery('participant.joined', 'group-design', 'user-bo');
  assert.equal((await handleWebhook(d.body, d.headers, SECRET, kv, now)).note, 'joined');
  assert.equal((await handleWebhook(d.body, d.headers, SECRET, kv, now)).note, 'duplicate');
  const l = delivery('participant.left', 'group-design', 'user-bo');
  await handleWebhook(l.body, l.headers, SECRET, kv, now);
  const list = await kv.list<Attendance>('attendance:design');
  assert.deepEqual(list.map((a) => a.type), ['left', 'joined']);
  assert.equal(list[0].identity, 'user-bo');
});

test('a wrong secret or a changed body is refused, other rooms and types are ignored', async () => {
  const kv = freshKv();
  const bad = delivery('participant.joined', 'group-design', 'user-bo', 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, kv, now)).status, 400);
  const good = delivery('participant.joined', 'group-design', 'user-bo');
  assert.equal((await handleWebhook(good.body.replace('user-bo', 'user-ana'), good.headers, SECRET, kv, now)).status, 400);
  const other = delivery('participant.joined', 'standup', 'user-bo');
  assert.equal((await handleWebhook(other.body, other.headers, SECRET, kv, now)).note, 'ignored');
  const started = delivery('room.started', 'group-design', 'user-bo');
  assert.equal((await handleWebhook(started.body, started.headers, SECRET, kv, now)).note, 'ignored');
  assert.deepEqual(await kv.list('attendance:design'), []);
});
