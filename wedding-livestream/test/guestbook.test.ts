import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { fakeRest, freshKv, garcia, request, tanaka, venue } from './helpers';
import { GET, POST } from '../app/api/guestbook/route';
import { POST as end } from '../app/api/end/route';

beforeEach(() => void freshKv());

test('an entry is kept, then sent to the room on the topic guestbook, with the household from the session', async () => {
  const { sent } = fakeRest();
  const res = await POST(request('/api/guestbook', tanaka, { text: 'Congratulations!', household: 'Someone else' }));
  assert.equal(res.status, 200);
  const { entry } = await res.json();
  assert.equal(entry.household, 'The Tanaka family');
  assert.equal(entry.names, 'Aiko and Ken');
  assert.equal(sent.length, 1);
  const [room, msg] = sent[0] as [string, { topic: string; payload: string }];
  assert.equal(room, 'wedding-test');
  assert.equal(msg.topic, 'guestbook');
  assert.deepEqual(JSON.parse(msg.payload), entry);

  const list = await (await GET(request('/api/guestbook', garcia, undefined, 'GET'))).json();
  assert.deepEqual(list.entries, [entry]);
});

test('entries are kept when the room is not open, and come back oldest first', async () => {
  fakeRest('not_found');
  await POST(request('/api/guestbook', tanaka, { text: 'first' }));
  await POST(request('/api/guestbook', garcia, { text: 'second' }));
  const { entries } = await (await GET(request('/api/guestbook', tanaka, undefined, 'GET'))).json();
  assert.deepEqual(entries.map((e: { text: string }) => e.text), ['first', 'second']);
});

test('guests only, not empty, not too long, not too often', async () => {
  const { sent } = fakeRest();
  assert.equal((await POST(request('/api/guestbook', null, { text: 'hi' }))).status, 401);
  assert.equal((await POST(request('/api/guestbook', venue, { text: 'hi' }))).status, 401);
  assert.equal((await GET(request('/api/guestbook', null, undefined, 'GET'))).status, 401);
  assert.equal((await POST(request('/api/guestbook', tanaka, { text: '   ' }))).status, 400);
  assert.equal((await POST(request('/api/guestbook', tanaka, { text: 'x'.repeat(501) }))).status, 400);
  for (let i = 0; i < 5; i++) assert.equal((await POST(request('/api/guestbook', tanaka, { text: `note ${i}` }))).status, 200);
  assert.equal((await POST(request('/api/guestbook', tanaka, { text: 'one more' }))).status, 429);
  assert.equal(sent.length, 5);
});

test('only the venue ends the stream', async () => {
  const { closed } = fakeRest();
  assert.equal((await end(request('/api/end', tanaka))).status, 403);
  assert.deepEqual(await (await end(request('/api/end', venue))).json(), { closed: true });
  assert.deepEqual(closed, ['wedding-test']);
});
