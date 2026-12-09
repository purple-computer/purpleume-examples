import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { freshKv } from './helpers';
import { attendance, createBooking, getBooking } from '../lib/bookings';
import { handleWebhook } from '../lib/webhook';

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
const now = new Date((S0 + 600) * 1000);
let n = 0;

function delivery(type: string, room: string, identity: string, sid: string, at: number, secret = SECRET) {
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created: S0 + at,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid, identity, name: identity } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0 + 600), 'Purpleume-Event-Id': event.id }) };
}

test('joins and leaves give each person first join, last leave and time in the room', async () => {
  const kv = freshKv();
  const b = await createBooking(kv, 'ana', S0 * 1000, 30);
  const events = [
    delivery('participant.left', b.room, 'user-ana', 'pa_a', 300), // a left before its joined: same result
    delivery('participant.joined', b.room, 'user-ana', 'pa_a', 0),
    delivery('participant.joined', b.room, 'user-tess', 'pa_t', 60),
    delivery('participant.left', b.room, 'user-tess', 'pa_t', 360),
  ];
  for (const d of events) assert.equal((await handleWebhook(d.body, d.headers, SECRET, kv, now)).status, 200);
  assert.equal((await handleWebhook(events[1].body, events[1].headers, SECRET, kv, now)).note, 'duplicate');
  const list = attendance((await getBooking(kv, b.id))!, S0 * 1000 + 3600_000);
  assert.deepEqual(
    list.sort((x, y) => x.identity.localeCompare(y.identity)).map((a) => [a.identity, a.seconds]),
    [
      ['user-ana', 300],
      ['user-tess', 300],
    ],
  );
});

test('a wrong secret is refused; other rooms and types are ignored', async () => {
  const kv = freshKv();
  const b = await createBooking(kv, 'ana', S0 * 1000, 30);
  const bad = delivery('participant.joined', b.room, 'user-ana', 'pa_a', 0, 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, kv, now)).status, 400);
  const other = delivery('participant.joined', 'standup', 'user-ana', 'pa_a', 0);
  assert.equal((await handleWebhook(other.body, other.headers, SECRET, kv, now)).note, 'ignored');
  const unknown = delivery('participant.joined', 'booking-ffffffff', 'user-ana', 'pa_a', 0);
  assert.equal((await handleWebhook(unknown.body, unknown.headers, SECRET, kv, now)).note, 'ignored');
  assert.deepEqual((await getBooking(kv, b.id))!.presence, []);
});
