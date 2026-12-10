import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MemoryStore } from '../lib/memory-store.js';
import { RECENT_SECONDS, WAITING_TTL_SECONDS } from '../lib/store.js';

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (seconds: number) => (now += seconds * 1000) };
}

test('the first person waits, the second is paired with them, both see the same room', async () => {
  const s = new MemoryStore(clock().now);
  assert.deepEqual(await s.match('a', '1.1.1.1'), { status: 'waiting' });
  const b = await s.match('b', '2.2.2.2');
  assert.equal(b.status, 'matched');
  if (b.status !== 'matched') return;
  assert.equal(b.peer, 'a');
  assert.match(b.room, /^random-[0-9a-f-]{36}$/);
  assert.deepEqual(await s.match('a', '1.1.1.1'), { status: 'matched', room: b.room, peer: 'b' });
  assert.deepEqual(await s.call('a'), { room: b.room, peer: 'b', peerIp: '2.2.2.2', ip: '1.1.1.1' });
  assert.deepEqual(await s.call('b'), { room: b.room, peer: 'a', peerIp: '1.1.1.1', ip: '2.2.2.2' });
});

test('four people make two pairs, in the order they came, and nobody is in two rooms', async () => {
  const s = new MemoryStore(clock().now);
  await s.match('a', '');
  const b = await s.match('b', '');
  await s.match('c', '');
  const d = await s.match('d', '');
  assert.equal(b.status === 'matched' && b.peer, 'a');
  assert.equal(d.status === 'matched' && d.peer, 'c');
  const rooms = new Set([(await s.call('a'))!.room, (await s.call('c'))!.room]);
  assert.equal(rooms.size, 2);
});

test('an odd third person waits until someone else comes', async () => {
  const s = new MemoryStore(clock().now);
  await s.match('a', '');
  await s.match('b', '');
  assert.deepEqual(await s.match('c', ''), { status: 'waiting' });
  assert.deepEqual(await s.match('c', ''), { status: 'waiting' });
  const d = await s.match('d', '');
  assert.equal(d.status === 'matched' && d.peer, 'c');
});

test('after Next, the two are not paired again at once, but each meets someone new', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.match('a', '');
  await s.match('b', '');
  // Both press Next (or one leaves and the other follows).
  await s.leave('a');
  await s.leave('b');
  assert.deepEqual(await s.match('a', ''), { status: 'waiting' });
  assert.deepEqual(await s.match('b', ''), { status: 'waiting' });
  const x = await s.match('x', '');
  assert.equal(x.status === 'matched' && x.peer, 'a');
  const y = await s.match('y', '');
  assert.equal(y.status === 'matched' && y.peer, 'b');
});

test('the same two can meet again once the recent window is over', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.match('a', '');
  await s.match('b', '');
  await s.leave('a');
  await s.leave('b');
  c.advance(RECENT_SECONDS + 1);
  await s.match('a', '');
  const b = await s.match('b', '');
  assert.equal(b.status === 'matched' && b.peer, 'a');
});

test('someone who stopped asking is not paired: they closed the page', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.match('gone', '');
  c.advance(WAITING_TTL_SECONDS + 1);
  assert.deepEqual(await s.match('b', ''), { status: 'waiting' });
});

test('leaving takes a person out of the queue', async () => {
  const s = new MemoryStore(clock().now);
  await s.match('a', '');
  await s.leave('a');
  assert.deepEqual(await s.match('b', ''), { status: 'waiting' });
});

test('a banned identity or IP address is refused, and the ban ends', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.ban('a', '9.9.9.9', 60);
  assert.deepEqual(await s.match('a', '1.1.1.1'), { status: 'banned' });
  assert.deepEqual(await s.match('other-id', '9.9.9.9'), { status: 'banned' });
  assert.deepEqual(await s.match('b', ''), { status: 'waiting' });
  c.advance(61);
  // b stopped asking for 61 s, so it asks again and waits; then a is let in.
  assert.deepEqual(await s.match('b', ''), { status: 'waiting' });
  const a = await s.match('a', '1.1.1.1');
  assert.equal(a.status === 'matched' && a.peer, 'b');
});

test('an unknown IP address ("") is never banned for everyone', async () => {
  const s = new MemoryStore(clock().now);
  await s.ban('a', '', 60);
  assert.deepEqual(await s.match('b', ''), { status: 'waiting' });
});

test('rate limit: requests over the limit in the window are refused, then allowed again', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  for (let i = 0; i < 3; i++) assert.equal(await s.hit('k', 3, 60), true);
  assert.equal(await s.hit('k', 3, 60), false);
  assert.equal(await s.hit('other', 3, 60), true);
  c.advance(61);
  assert.equal(await s.hit('k', 3, 60), true);
});
