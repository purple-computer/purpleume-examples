import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { ana, bo, cy, fakeRest, freshKv, request } from './helpers';
import { POST as report } from '../app/api/report/route';
import { getCase } from '../lib/reports';
import type { MemoryKv } from '../lib/kv';

let kv: MemoryKv;
beforeEach(() => void (kv = freshKv()));
const room = { lobby: ['u-ana', 'u-bo', 'u-cy', 'u-dee'] };

test('a report is stored on the reported person\'s case after checking that both are in the room', async () => {
  const rest = fakeRest(room);
  const res = await report(request('/api/report', ana, { room: 'lobby', identity: 'u-dee', reason: 'harassment', comment: 'shouting' }));
  assert.deepEqual(await res.json(), { autoRemoved: false, reporters: 1 });
  const c = (await getCase(kv, 'u-dee'))!;
  assert.equal(c.status, 'open');
  assert.equal(c.name, 'DEE');
  assert.deepEqual(c.reports.map((r) => [r.reporter, r.reason, r.comment]), [['u-ana', 'harassment', 'shouting']]);
  assert.equal(rest.calls.length, 0);
});

test('refused: not in the room, the room not open, yourself, a bad reason, no session', async () => {
  fakeRest({ lobby: ['u-ana', 'u-dee'] });
  assert.equal((await report(request('/api/report', bo, { room: 'lobby', identity: 'u-dee', reason: 'spam' }))).status, 404);
  assert.equal((await report(request('/api/report', ana, { room: 'lobby', identity: 'u-zed', reason: 'spam' }))).status, 404);
  assert.equal((await report(request('/api/report', ana, { room: 'closed-room', identity: 'u-dee', reason: 'spam' }))).status, 404);
  assert.equal((await report(request('/api/report', ana, { room: 'lobby', identity: 'u-ana', reason: 'spam' }))).status, 400);
  assert.equal((await report(request('/api/report', ana, { room: 'lobby', identity: 'u-dee', reason: 'boring' }))).status, 400);
  assert.equal((await report(request('/api/report', null, { room: 'lobby', identity: 'u-dee', reason: 'spam' }))).status, 401);
  assert.equal(await getCase(kv, 'u-dee'), null);
});

test('three different people remove the reported person at once, without a ban; repeats do not count', async () => {
  const rest = fakeRest(room);
  const r = (who: typeof ana) => report(request('/api/report', who, { room: 'lobby', identity: 'u-dee', reason: 'violence' }));
  await r(ana);
  await r(ana);
  assert.deepEqual(await (await r(bo)).json(), { autoRemoved: false, reporters: 2 });
  assert.equal(rest.calls.length, 0);
  assert.deepEqual(await (await r(cy)).json(), { autoRemoved: true, reporters: 3 });
  assert.deepEqual(rest.calls, [['remove', 'lobby', 'u-dee']]);
  const c = (await getCase(kv, 'u-dee'))!;
  assert.equal(c.autoRemoved?.room, 'lobby');
  assert.equal(c.reports.length, 4);
});

test('one person cannot flood reports', async () => {
  fakeRest(room);
  for (let i = 0; i < 10; i++) await report(request('/api/report', ana, { room: 'lobby', identity: 'u-dee', reason: 'spam' }));
  assert.equal((await report(request('/api/report', ana, { room: 'lobby', identity: 'u-bo', reason: 'spam' }))).status, 429);
});

test('reports are counted per room toward the automatic removal', async () => {
  fakeRest({ ...room, other: ['u-bo', 'u-dee'] });
  await report(request('/api/report', ana, { room: 'lobby', identity: 'u-dee', reason: 'spam' }));
  await report(request('/api/report', cy, { room: 'lobby', identity: 'u-dee', reason: 'spam' }));
  assert.deepEqual(await (await report(request('/api/report', bo, { room: 'other', identity: 'u-dee', reason: 'spam' }))).json(), { autoRemoved: false, reporters: 1 });
});
