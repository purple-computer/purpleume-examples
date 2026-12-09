import { expect, test } from 'vitest';

import { MemoryStore, RECENT_SECONDS, WAITING_TTL_SECONDS } from '../api/_store.js';

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (seconds: number) => (now += seconds * 1000) };
}

test('the first person waits, the second is paired with them, both see the same room', async () => {
  const s = new MemoryStore(clock().now);
  expect(await s.match('a', '1.1.1.1')).toEqual({ status: 'waiting' });
  const b = await s.match('b', '2.2.2.2');
  if (b.status !== 'matched') throw new Error(b.status);
  expect(b.peer).toBe('a');
  expect(b.room).toMatch(/^random-[0-9a-f-]{36}$/);
  expect(await s.match('a', '1.1.1.1')).toEqual({ status: 'matched', room: b.room, peer: 'b' });
  expect(await s.call('a')).toEqual({ room: b.room, peer: 'b', peerIp: '2.2.2.2', ip: '1.1.1.1' });
  expect(await s.call('b')).toEqual({ room: b.room, peer: 'a', peerIp: '1.1.1.1', ip: '2.2.2.2' });
});

test('four people make two pairs, in the order they came, and nobody is in two rooms', async () => {
  const s = new MemoryStore(clock().now);
  await s.match('a', '');
  const b = await s.match('b', '');
  await s.match('c', '');
  const d = await s.match('d', '');
  expect(b.status === 'matched' && b.peer).toBe('a');
  expect(d.status === 'matched' && d.peer).toBe('c');
  expect(new Set([(await s.call('a'))!.room, (await s.call('c'))!.room]).size).toBe(2);
});

test('after Next, the two are not paired again at once, but each meets someone new', async () => {
  const s = new MemoryStore(clock().now);
  await s.match('a', '');
  await s.match('b', '');
  await s.leave('a');
  await s.leave('b');
  expect(await s.match('a', '')).toEqual({ status: 'waiting' });
  expect(await s.match('b', '')).toEqual({ status: 'waiting' });
  const x = await s.match('x', '');
  expect(x.status === 'matched' && x.peer).toBe('a');
  const y = await s.match('y', '');
  expect(y.status === 'matched' && y.peer).toBe('b');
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
  expect(b.status === 'matched' && b.peer).toBe('a');
});

test('someone who stopped asking is not paired: they closed the page', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.match('gone', '');
  c.advance(WAITING_TTL_SECONDS + 1);
  expect(await s.match('b', '')).toEqual({ status: 'waiting' });
});

test('a banned identity or IP address is refused, an unknown address is never banned for everyone, and the ban ends', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.ban('a', '9.9.9.9', 60);
  await s.ban('z', '', 60);
  expect(await s.match('a', '1.1.1.1')).toEqual({ status: 'banned' });
  expect(await s.match('other-id', '9.9.9.9')).toEqual({ status: 'banned' });
  expect(await s.match('b', '')).toEqual({ status: 'waiting' });
  c.advance(61);
  expect(await s.match('b', '')).toEqual({ status: 'waiting' });
  const a = await s.match('a', '1.1.1.1');
  expect(a.status === 'matched' && a.peer).toBe('b');
});

test('rate limit and webhook event ids', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  for (let i = 0; i < 3; i++) expect(await s.hit('k', 3, 60)).toBe(true);
  expect(await s.hit('k', 3, 60)).toBe(false);
  c.advance(61);
  expect(await s.hit('k', 3, 60)).toBe(true);
  expect(await s.firstTime('evt_1')).toBe(true);
  expect(await s.firstTime('evt_1')).toBe(false);
});
