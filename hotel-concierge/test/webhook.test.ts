import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import './helpers';
import { MemoryKv, setKv } from '../lib/kv';
import { addRequest, answer, checkIn, guestIdentity, requestById } from '../lib/desk';
import { handleWebhook } from '../lib/webhook';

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
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity }, reason: 'left' },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

beforeEach(() => setKv(new MemoryKv()));

test('the guest leaving the call finishes the request, once', async () => {
  const stay = await checkIn('101');
  const req = await addRequest(stay, false);
  const answered = (await answer(req.id))!;
  // The concierge leaving does not end the request.
  const other = delivery('participant.left', answered.room!, 'concierge');
  assert.equal((await handleWebhook(other.body, other.headers, SECRET, now)).note, 'ignored');

  const left = delivery('participant.left', answered.room!, guestIdentity(req.id));
  assert.equal((await handleWebhook(left.body, left.headers, SECRET, now)).note, 'guest left');
  assert.equal((await requestById(req.id))?.status, 'done');
  assert.equal((await handleWebhook(left.body, left.headers, SECRET, now)).note, 'duplicate');
});

test('a wrong secret or a changed body is refused', async () => {
  const stay = await checkIn('102');
  const req = await addRequest(stay, true);
  const answered = (await answer(req.id))!;
  const bad = delivery('participant.left', answered.room!, guestIdentity(req.id), 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, now)).status, 400);
  const good = delivery('room.finished', 'concierge-other', 'x');
  assert.equal((await handleWebhook(good.body.replace('concierge-other', answered.room!), good.headers, SECRET, now)).status, 400);
  assert.equal((await requestById(req.id))?.status, 'answered');

  const finished = delivery('room.finished', answered.room!, 'x');
  assert.equal((await handleWebhook(finished.body, finished.headers, SECRET, now)).note, 'room finished');
  assert.equal((await requestById(req.id))?.status, 'done');
});
