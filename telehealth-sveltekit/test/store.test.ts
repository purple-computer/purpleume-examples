import { expect, test } from 'vitest';

import { MemoryStore, VISIT_TTL_SECONDS } from '../src/lib/server/store.ts';

test('one patient per visit, admit only while waiting, ended stays ended', async () => {
  let now = 1_000;
  const store = new MemoryStore(() => now);
  await store.create('v1', now);
  expect(await store.admit('v1', now)).toEqual({ error: 'not_waiting' });
  expect(await store.checkIn('v1', 'patient-a', 'Ana', now)).toMatchObject({ visit: { status: 'waiting', waitingSince: 1_000 } });
  expect(await store.checkIn('v1', 'patient-b', 'Bo', now)).toEqual({ error: 'taken' });
  expect(await store.checkIn('v1', 'patient-a', 'Ana L', now + 5)).toMatchObject({ visit: { status: 'waiting', name: 'Ana L', waitingSince: 1_000 } });
  expect(await store.admit('v1', now)).toMatchObject({ visit: { status: 'admitted' } });
  expect(await store.admit('v1', now)).toEqual({ error: 'not_waiting' });
  expect(await store.end('v1', now)).toMatchObject({ visit: { status: 'ended', endedAt: 1_000 } });
  expect(await store.checkIn('v1', 'patient-a', 'Ana', now)).toEqual({ error: 'ended' });
  expect(await store.end('missing', now)).toEqual({ error: 'missing' });

  now += VISIT_TTL_SECONDS * 1000 + 1;
  expect(await store.get('v1')).toBeNull();
  expect(await store.list()).toEqual([]);
});

test('the webhook times: the first room.started is kept, an event id counts once', async () => {
  const store = new MemoryStore();
  await store.create('v1', Date.now());
  expect(await store.noteRoom('v1', 'roomStartedAt', 10)).toBe(true);
  expect(await store.noteRoom('v1', 'roomStartedAt', 20)).toBe(true);
  expect(await store.noteRoom('v1', 'roomFinishedAt', 30)).toBe(true);
  expect(await store.get('v1')).toMatchObject({ roomStartedAt: 10, roomFinishedAt: 30 });
  expect(await store.noteRoom('nope', 'roomStartedAt', 10)).toBe(false);
  expect(await store.firstDelivery('evt_1')).toBe(true);
  expect(await store.firstDelivery('evt_1')).toBe(false);
});

test('the list is newest first', async () => {
  const store = new MemoryStore(() => 5_000);
  await store.create('old', 1_000);
  await store.create('new', 2_000);
  expect((await store.list()).map((v) => v.id)).toEqual(['new', 'old']);
});
