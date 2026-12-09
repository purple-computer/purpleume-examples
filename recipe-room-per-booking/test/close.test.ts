import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { freshKv, request } from './helpers';
import { closeEnded, createBooking, getBooking } from '../lib/bookings';
import type { MemoryKv } from '../lib/kv';
import { setRest, type Rest } from '../lib/purpleume';
import { GET as cron } from '../app/api/cron/close/route';

let kv: MemoryKv;
let closed: string[];
const standIn = (fail?: string) =>
  ({
    rooms: {
      close: async (room: string) => {
        closed.push(room);
        if (fail) throw Object.assign(new Error(fail), { code: fail });
      },
    },
  }) as unknown as Rest;

beforeEach(() => {
  kv = freshKv();
  closed = [];
});

test('rooms of ended bookings are closed once; others are left alone', async () => {
  const now = Date.now();
  const over = await createBooking(kv, 'ana', now - 40 * 60_000, 30);
  const live = await createBooking(kv, 'bo', now - 5 * 60_000, 30);
  assert.deepEqual(await closeEnded(kv, standIn(), now), [over.room]);
  assert.deepEqual(closed, [over.room]);
  assert.equal((await getBooking(kv, over.id))!.closedAt, now);
  assert.equal((await getBooking(kv, live.id))!.closedAt, null);
  assert.deepEqual(await closeEnded(kv, standIn(), now), []);
});

test('an empty room (not_found) counts as closed; other errors are tried again', async () => {
  const over = await createBooking(kv, 'ana', Date.now() - 40 * 60_000, 30);
  assert.deepEqual(await closeEnded(kv, standIn('internal'), Date.now()), []);
  assert.equal((await getBooking(kv, over.id))!.closedAt, null);
  assert.deepEqual(await closeEnded(kv, standIn('not_found'), Date.now()), [over.room]);
});

test('with CRON_SECRET, the cron route answers only to it', async () => {
  setRest(standIn());
  await createBooking(kv, 'ana', Date.now() - 40 * 60_000, 30);
  process.env.CRON_SECRET = 'a-long-random-cron-secret';
  try {
    assert.equal((await cron(request('/api/cron/close', null, undefined, 'GET'))).status, 401);
    const ok = new Request('http://localhost/api/cron/close', { headers: { authorization: 'Bearer a-long-random-cron-secret' } });
    const res = await cron(ok);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).closed.length, 1);
  } finally {
    delete process.env.CRON_SECRET;
  }
});
