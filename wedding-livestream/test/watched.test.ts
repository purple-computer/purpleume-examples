import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { freshKv, request, tanaka, venue } from './helpers';
import { handleWebhook } from '../lib/watched';
import { GET } from '../app/api/keepsake/route';

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
const now = new Date((S0 + 10) * 1000);
let n = 0;

function delivery(type: string, room: string, identity: string, name: string, created = S0, secret = SECRET) {
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('guests who joined are recorded once per event, and the couple sees them by household', async () => {
  const store = freshKv();
  const a = delivery('participant.joined', 'wedding-test', 'guest-tanaka-11111111', 'Aiko (The Tanaka family)');
  assert.equal((await handleWebhook(a.body, a.headers, SECRET, store, 'wedding-test', now)).note, 'recorded');
  assert.equal((await handleWebhook(a.body, a.headers, SECRET, store, 'wedding-test', now)).note, 'duplicate');
  const b = delivery('participant.joined', 'wedding-test', 'guest-tanaka-22222222', 'Ken (The Tanaka family)', S0 + 60);
  await handleWebhook(b.body, b.headers, SECRET, store, 'wedding-test', now);
  const v = delivery('participant.joined', 'wedding-test', 'venue', 'Venue');
  assert.equal((await handleWebhook(v.body, v.headers, SECRET, store, 'wedding-test', now)).note, 'ignored');

  const res = await GET(request('/api/keepsake', venue, undefined, 'GET'));
  const { watched } = await res.json();
  assert.deepEqual(watched, [{ household: 'The Tanaka family', names: ['Aiko (The Tanaka family)', 'Ken (The Tanaka family)'], firstJoined: S0 }]);
  assert.equal((await GET(request('/api/keepsake', tanaka, undefined, 'GET'))).status, 403);
});

test('a wrong secret or a changed body is refused; other rooms and types are ignored', async () => {
  const store = freshKv();
  const bad = delivery('participant.joined', 'wedding-test', 'guest-tanaka-11111111', 'Aiko', S0, 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, store, 'wedding-test', now)).status, 400);
  const good = delivery('participant.joined', 'wedding-test', 'guest-tanaka-11111111', 'Aiko');
  assert.equal((await handleWebhook(good.body.replace('tanaka', 'garcia'), good.headers, SECRET, store, 'wedding-test', now)).status, 400);
  const other = delivery('participant.joined', 'another-room', 'guest-tanaka-11111111', 'Aiko');
  assert.equal((await handleWebhook(other.body, other.headers, SECRET, store, 'wedding-test', now)).note, 'ignored');
  const left = delivery('participant.left', 'wedding-test', 'guest-tanaka-11111111', 'Aiko');
  assert.equal((await handleWebhook(left.body, left.headers, SECRET, store, 'wedding-test', now)).note, 'ignored');
  assert.deepEqual(await store.list('watched:wedding-test'), []);
});
