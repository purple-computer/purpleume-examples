import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ana, sam, yuki } from './helpers';
import { MemoryKv } from '../lib/kv';
import { ban, leave, match, ONE_WAY_AFTER_MS, RECENT_SECONDS, WAITING_TTL_MS } from '../lib/matcher';

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

test('a Japanese speaker learning English is paired with an English speaker learning Japanese', async () => {
  const c = clock();
  const kv = new MemoryKv(c.now);
  assert.deepEqual(await match(kv, yuki, c.now()), { status: 'waiting' });
  const r = await match(kv, sam, c.now());
  assert.equal(r.status, 'matched');
  if (r.status !== 'matched') return;
  assert.equal(r.partner.id, 'yuki');
  assert.match(r.session.room, /^lx-[0-9a-f-]{36}$/);
  // Yuki waited longer: the first half in English (what Yuki learns), then Japanese.
  assert.deepEqual([r.session.first, r.session.second], ['en', 'ja']);
  assert.equal(r.session.switchAt - r.session.startAt, 300_000);
  assert.equal(r.session.endAt - r.session.startAt, 600_000);
  // Yuki's next request finds the same session.
  const y = await match(kv, yuki, c.now());
  assert.equal(y.status === 'matched' && y.session.room, r.session.room);
});

test('no one-way match at first; after the wait, someone who speaks what you learn', async () => {
  const c = clock();
  const kv = new MemoryKv(c.now);
  await match(kv, ana, c.now()); // speaks es, learns en
  assert.deepEqual(await match(kv, sam, c.now()), { status: 'waiting' }); // speaks en, learns ja
  // Both keep asking while they wait.
  for (let t = 5000; t < ONE_WAY_AFTER_MS; t += 5000) {
    c.advance(5000);
    assert.deepEqual(await match(kv, ana, c.now()), { status: 'waiting' });
    assert.deepEqual(await match(kv, sam, c.now()), { status: 'waiting' });
  }
  c.advance(5000);
  await match(kv, ana, c.now());
  const r = await match(kv, sam, c.now());
  assert.equal(r.status, 'matched');
  if (r.status !== 'matched') return;
  // One-way: Sam teaches English to Ana for the whole session.
  assert.deepEqual([r.session.first, r.session.second], ['en', 'en']);
});

test('a reciprocal partner is preferred over a one-way one', async () => {
  const c = clock();
  const kv = new MemoryKv(c.now);
  await match(kv, ana, c.now());
  c.advance(ONE_WAY_AFTER_MS);
  await match(kv, ana, c.now());
  await match(kv, yuki, c.now());
  c.advance(ONE_WAY_AFTER_MS);
  await match(kv, ana, c.now());
  await match(kv, yuki, c.now());
  const r = await match(kv, sam, c.now());
  assert.equal(r.status === 'matched' && r.partner.id, 'yuki');
});

test('someone who stopped asking is not paired, and after Next the two are not paired again at once', async () => {
  const c = clock();
  const kv = new MemoryKv(c.now);
  await match(kv, yuki, c.now());
  c.advance(WAITING_TTL_MS + 1);
  assert.deepEqual(await match(kv, sam, c.now()), { status: 'waiting' });
  await match(kv, yuki, c.now());
  await leave(kv, yuki.id);
  await leave(kv, sam.id);
  await match(kv, yuki, c.now());
  assert.deepEqual(await match(kv, sam, c.now()), { status: 'waiting' }, 'they were just paired');
  c.advance(RECENT_SECONDS * 1000 + 1);
  await match(kv, yuki, c.now());
  assert.equal((await match(kv, sam, c.now())).status, 'matched');
});

test('a banned learner is refused', async () => {
  const kv = new MemoryKv();
  await ban(kv, yuki.id, 60);
  assert.deepEqual(await match(kv, yuki, Date.now()), { status: 'banned' });
});
