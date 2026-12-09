import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '@purpleume/server';

import { attendee, freshKv, presenter, request } from './helpers';
import { handleWebhook, summarize, type Entry } from '../lib/attendance';
import { GET } from '../app/api/attendance/route';

const SECRET = 'whsec_' + 'test'.repeat(8);
const S0 = 1_900_000_000;
const now = new Date((S0 + 10) * 1000);
let n = 0;

function delivery(type: string, room: string, identity: string, created = S0, secret = SECRET) {
  const event = {
    id: `evt_${String(++n).padStart(26, '0')}`,
    type,
    created,
    region: 'global',
    project: 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
    apiVersion: '2026-11-15',
    data: { room: { name: room, sid: 'rm_1' }, participant: { sid: 'pa_1', identity, name: 'Ann' } },
  };
  const body = JSON.stringify(event);
  return { body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('joins and leaves of the webinar room are recorded once, and presenters read the report', async () => {
  const store = freshKv();
  const j = delivery('participant.joined', 'webinar-test', 'attendee-a1', S0);
  assert.equal((await handleWebhook(j.body, j.headers, SECRET, store, 'webinar-test', now)).note, 'joined');
  assert.equal((await handleWebhook(j.body, j.headers, SECRET, store, 'webinar-test', now)).note, 'duplicate');
  const l = delivery('participant.left', 'webinar-test', 'attendee-a1', S0 + 1800);
  assert.equal((await handleWebhook(l.body, l.headers, SECRET, store, 'webinar-test', now)).note, 'left');

  const res = await GET(request('/api/attendance', presenter, undefined, 'GET'));
  const { attendees } = await res.json();
  assert.equal(attendees.length, 1);
  assert.equal(attendees[0].seconds, 1800);
  assert.equal(attendees[0].present, false);
  assert.equal((await GET(request('/api/attendance', attendee, undefined, 'GET'))).status, 403);
});

test('a wrong secret or a changed body is refused; other rooms and types are ignored', async () => {
  const store = freshKv();
  const bad = delivery('participant.joined', 'webinar-test', 'attendee-a1', S0, 'whsec_' + 'nope'.repeat(8));
  assert.equal((await handleWebhook(bad.body, bad.headers, SECRET, store, 'webinar-test', now)).status, 400);
  const good = delivery('participant.joined', 'webinar-test', 'attendee-a1');
  assert.equal((await handleWebhook(good.body.replace('attendee-a1', 'attendee-a2'), good.headers, SECRET, store, 'webinar-test', now)).status, 400);
  const other = delivery('participant.joined', 'another-room', 'attendee-a1');
  assert.equal((await handleWebhook(other.body, other.headers, SECRET, store, 'webinar-test', now)).note, 'ignored');
  assert.deepEqual(await store.list('attendance:webinar-test'), []);
});

test('the report adds up visits, in event order even when deliveries come out of order', () => {
  const e = (type: Entry['type'], at: number): Entry => ({ type, identity: 'attendee-a1', at });
  const [a] = summarize([e('left', 900), e('joined', 100), e('joined', 1000), e('left', 400), e('joined', 600)]);
  assert.equal(a.seconds, 300 + 300);
  assert.equal(a.present, true);
  assert.equal(a.firstJoined, 100);
});
