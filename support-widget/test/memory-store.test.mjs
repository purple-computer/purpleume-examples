import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MemoryStore } from '../lib/memory-store.js';
import { MAX_WAITING, WAIT_SECONDS } from '../lib/store.js';

function clock() {
  const c = { t: 1_000_000 };
  c.now = () => c.t;
  return c;
}

const ticket = (id, createdAt) => ({ id, keyHash: 'h', name: id, page: '', origin: 'https://a.example', createdAt });

test('waiting tickets come oldest first', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.create(ticket('b', 2));
  await s.create(ticket('a', 1));
  assert.deepEqual((await s.waiting()).map((t) => t.id), ['a', 'b']);
});

test('a visitor who stops asking leaves the queue', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.create(ticket('a', 1));
  await s.create(ticket('b', 2));
  c.t += (WAIT_SECONDS - 1) * 1000;
  await s.touch('a');
  c.t += 2000;
  assert.deepEqual((await s.waiting()).map((t) => t.id), ['a']);
  assert.equal(await s.get('b'), null);
});

test('only one agent gets a visitor', async () => {
  const s = new MemoryStore(clock().now);
  await s.create(ticket('a', 1));
  const first = await s.accept('a', 'agent-1', 'Ana');
  assert.equal(first.state, 'accepted');
  assert.equal(first.agent, 'agent-1');
  assert.equal(await s.accept('a', 'agent-2', 'Ben'), null);
  assert.deepEqual(await s.waiting(), []);
});

test('an answered call outlives the waiting timeout, and ends', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.create(ticket('a', 1));
  await s.accept('a', 'agent-1', 'Ana');
  c.t += 10 * 60 * 1000;
  assert.equal((await s.get('a')).state, 'accepted');
  const before = await s.end('a');
  assert.equal(before.state, 'accepted');
  assert.equal((await s.get('a')).state, 'ended');
  assert.equal(await s.accept('a', 'agent-2', 'Ben'), null);
});

test('the queue has a size limit', async () => {
  const s = new MemoryStore(clock().now);
  for (let i = 0; i < MAX_WAITING; i++) assert.ok(await s.create(ticket(`t${i}`, i)));
  assert.equal(await s.create(ticket('one-too-many', 999)), false);
});

test('rate limits count per window', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  assert.ok(await s.hit('k', 2, 60));
  assert.ok(await s.hit('k', 2, 60));
  assert.equal(await s.hit('k', 2, 60), false);
  c.t += 60_001;
  assert.ok(await s.hit('k', 2, 60));
});
