import { expect, test } from 'vitest';

import { memoryStore } from '../api/_store.js';
import { waitTime } from '../src/app/wait-time.ts';

test('a visit goes open, waiting, admitted, ended', async () => {
  const s = memoryStore();
  const t = Date.now(); // the times below are offsets from now
  await s.create('v1', t + 1000);
  expect(await s.get('v1')).toMatchObject({ status: 'open' });
  expect(await s.admit('v1', t + 1500)).toEqual({ error: 'not_waiting' });
  expect(await s.checkIn('v1', 'p1', 'Ana', t + 2000)).toMatchObject({ visit: { status: 'waiting', patient: 'p1', name: 'Ana', waitingSince: t + 2000 } });
  // Checking in again keeps the waiting time; another patient is refused.
  expect(await s.checkIn('v1', 'p1', 'Ana B.', t + 3000)).toMatchObject({ visit: { waitingSince: t + 2000, name: 'Ana B.' } });
  expect(await s.checkIn('v1', 'p2', 'Bo', t + 3000)).toEqual({ error: 'taken' });
  expect(await s.admit('v1', t + 4000)).toMatchObject({ visit: { status: 'admitted', admittedAt: t + 4000 } });
  expect(await s.checkIn('v1', 'p1', 'Ana', t + 4500)).toMatchObject({ visit: { status: 'admitted' } });
  expect(await s.end('v1', t + 5000)).toMatchObject({ visit: { status: 'ended', endedAt: t + 5000 } });
  expect(await s.end('v1', t + 6000)).toMatchObject({ visit: { endedAt: t + 5000 } });
  expect(await s.checkIn('v1', 'p1', 'Ana', t + 7000)).toEqual({ error: 'ended' });
  expect(await s.checkIn('nope', 'p1', 'Ana', t + 7000)).toEqual({ error: 'missing' });
});

test('the list is newest first, and a returned visit cannot change the store', async () => {
  const s = memoryStore();
  const now = Date.now();
  await s.create('a', now - 2000);
  await s.create('b', now - 1000);
  const list = await s.list();
  expect(list.map((v) => v.id)).toEqual(['b', 'a']);
  list[0].status = 'ended';
  expect((await s.get('b'))?.status).toBe('open');
});

test('visits are forgotten after 12 hours', async () => {
  const s = memoryStore();
  await s.create('old', Date.now() - 13 * 3600_000);
  expect(await s.get('old')).toBeNull();
  expect(await s.list()).toEqual([]);
});

test('wait times read as seconds, then minutes', () => {
  expect(waitTime(undefined, 0)).toBe('');
  expect(waitTime(0, 35_000)).toBe('35 s');
  expect(waitTime(0, 4 * 60_000 + 10_000)).toBe('4 min');
});
