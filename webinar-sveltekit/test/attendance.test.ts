import { expect, test } from 'vitest';

import { signWebhook } from '@purpleume/server';

import { attendance, handleWebhook, summarize, type Entry } from '../src/lib/server/attendance.ts';
import { freshKv, ROOM } from './helpers.ts';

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
  return { body: new TextEncoder().encode(body), text: body, headers: new Headers({ 'Purpleume-Signature': signWebhook(body, secret, S0), 'Purpleume-Event-Id': event.id }) };
}

test('joins and leaves of the webinar room are recorded once, and add up in the report', async () => {
  const store = freshKv();
  const j = delivery('participant.joined', ROOM, 'attendee-a1', S0);
  expect((await handleWebhook(j.body, j.headers, SECRET, store, ROOM, now)).note).toBe('joined');
  expect((await handleWebhook(j.body, j.headers, SECRET, store, ROOM, now)).note).toBe('duplicate');
  const l = delivery('participant.left', ROOM, 'attendee-a1', S0 + 1800);
  expect((await handleWebhook(l.body, l.headers, SECRET, store, ROOM, now)).note).toBe('left');
  const { attendees } = await attendance(store, ROOM);
  expect(attendees).toHaveLength(1);
  expect(attendees[0]).toMatchObject({ identity: 'attendee-a1', name: 'Ann', seconds: 1800, present: false });
});

test('a wrong secret or a changed body is refused; other rooms and types are ignored', async () => {
  const store = freshKv();
  const bad = delivery('participant.joined', ROOM, 'attendee-a1', S0, 'whsec_' + 'nope'.repeat(8));
  expect((await handleWebhook(bad.body, bad.headers, SECRET, store, ROOM, now)).status).toBe(400);
  const good = delivery('participant.joined', ROOM, 'attendee-a1');
  expect((await handleWebhook(good.text.replace('attendee-a1', 'attendee-a2'), good.headers, SECRET, store, ROOM, now)).status).toBe(400);
  const other = delivery('participant.joined', 'another-room', 'attendee-a1');
  expect((await handleWebhook(other.body, other.headers, SECRET, store, ROOM, now)).note).toBe('ignored');
  const type = delivery('room.started', ROOM, 'attendee-a1');
  expect((await handleWebhook(type.body, type.headers, SECRET, store, ROOM, now)).note).toBe('ignored');
  expect(await store.list(`attendance:${ROOM}`)).toEqual([]);
});

test('the report adds up visits, in event order even when deliveries come out of order', () => {
  const e = (type: Entry['type'], at: number): Entry => ({ type, identity: 'attendee-a1', at });
  const [a] = summarize([e('left', 900), e('joined', 100), e('joined', 1000), e('left', 400), e('joined', 600)]);
  expect(a!.seconds).toBe(300 + 300);
  expect(a!.present).toBe(true);
  expect(a!.firstJoined).toBe(100);
});
