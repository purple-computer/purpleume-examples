import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MemoryStore } from '../lib/memory-store.js';
import { GONE_SECONDS, RING_SECONDS } from '../lib/store.js';

function clock() {
  let t = 1_000_000;
  return { now: () => t, advance: (seconds: number) => (t += seconds * 1000) };
}

test('a call rings, is accepted, and ends', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  const r = await s.start('alex', 'sam');
  assert.ok(r.ok);
  const id = r.call.id;
  assert.match(id, /^call-[0-9a-f-]{36}$/);
  assert.equal((await s.poll('sam'))?.state, 'ringing');
  assert.equal(await s.accept(id, 'alex'), null, 'only the person called can answer');
  assert.equal((await s.accept(id, 'sam'))?.state, 'active');
  const ended = await s.end(id, 'hung_up', 'sam');
  assert.equal(ended?.state, 'ended');
  assert.equal(ended?.endedBy, 'sam');
  // Ending again keeps the first reason.
  assert.equal((await s.end(id, 'moderation', null))?.reason, 'hung_up');
});

test('nobody can be rung twice at once, and two calls at the same moment make one', async () => {
  const s = new MemoryStore(clock().now);
  assert.ok((await s.start('alex', 'sam')).ok);
  assert.deepEqual(await s.start('sam', 'alex'), { ok: false, reason: 'busy' });
  assert.deepEqual(await s.start('alex', 'kim'), { ok: false, reason: 'busy' });
});

test('a call nobody answers is missed, and cannot be answered after that', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  const r = await s.start('alex', 'sam');
  assert.ok(r.ok);
  for (let i = 0; i <= RING_SECONDS; i += 5) {
    c.advance(5);
    await s.poll('alex');
  }
  assert.equal((await s.poll('sam'))?.reason, 'missed');
  assert.equal(await s.accept(r.call.id, 'sam'), null);
  assert.ok((await s.start('alex', 'sam')).ok, 'a new call can start');
});

test('a caller who closes the app cancels the ringing', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  assert.ok((await s.start('alex', 'sam')).ok);
  c.advance(GONE_SECONDS + 1);
  assert.equal((await s.poll('sam'))?.reason, 'canceled');
});

test('a call where one person stops asking ends as lost', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  const r = await s.start('alex', 'sam');
  assert.ok(r.ok);
  await s.accept(r.call.id, 'sam');
  for (let i = 0; i < GONE_SECONDS; i += 5) {
    c.advance(5);
    assert.equal((await s.poll('alex'))?.state, 'active');
    await s.poll('sam');
  }
  // Sam stops asking.
  c.advance(GONE_SECONDS + 1);
  const call = await s.poll('alex');
  assert.equal(call?.state, 'ended');
  assert.equal(call?.reason, 'lost');
});

test('after a block, neither can call the other', async () => {
  const s = new MemoryStore(clock().now);
  await s.block('alex', 'sam', 60);
  assert.deepEqual(await s.start('sam', 'alex'), { ok: false, reason: 'blocked' });
  assert.deepEqual(await s.start('alex', 'sam'), { ok: false, reason: 'blocked' });
});

test('webhook event ids are handled once, unless forgotten', async () => {
  const s = new MemoryStore(clock().now);
  assert.equal(await s.once('evt_1', 60), true);
  assert.equal(await s.once('evt_1', 60), false);
  await s.forget('evt_1');
  assert.equal(await s.once('evt_1', 60), true);
});

test('the request limit counts in a fixed window', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  assert.equal(await s.hit('k', 2, 60), true);
  assert.equal(await s.hit('k', 2, 60), true);
  assert.equal(await s.hit('k', 2, 60), false);
  c.advance(61);
  assert.equal(await s.hit('k', 2, 60), true);
});
