import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_WAITING, Tickets, WAIT_SECONDS } from '../tickets.mjs';

function clock() {
  const c = { t: 1_000_000 };
  c.now = () => c.t;
  return c;
}

const ticket = (id, createdAt) => ({ id, keyHash: 'h', name: id, page: '', origin: 'https://a.example', createdAt });

test('waiting tickets come oldest first', () => {
  const c = clock();
  const s = new Tickets(c.now);
  s.create(ticket('b', 2));
  s.create(ticket('a', 1));
  assert.deepEqual((s.waiting()).map((t) => t.id), ['a', 'b']);
});

test('a visitor who stops asking leaves the queue', () => {
  const c = clock();
  const s = new Tickets(c.now);
  s.create(ticket('a', 1));
  s.create(ticket('b', 2));
  c.t += (WAIT_SECONDS - 1) * 1000;
  s.touch('a');
  c.t += 2000;
  assert.deepEqual((s.waiting()).map((t) => t.id), ['a']);
  assert.equal(s.get('b'), null);
});

test('only one agent gets a visitor', () => {
  const s = new Tickets(clock().now);
  s.create(ticket('a', 1));
  const first = s.accept('a', 'agent-1', 'Ana');
  assert.equal(first.state, 'accepted');
  assert.equal(first.agent, 'agent-1');
  assert.equal(s.accept('a', 'agent-2', 'Ben'), null);
  assert.deepEqual(s.waiting(), []);
});

test('an answered call outlives the waiting timeout, and ends', () => {
  const c = clock();
  const s = new Tickets(c.now);
  s.create(ticket('a', 1));
  s.accept('a', 'agent-1', 'Ana');
  c.t += 10 * 60 * 1000;
  assert.equal((s.get('a')).state, 'accepted');
  const before = s.end('a');
  assert.equal(before.state, 'accepted');
  assert.equal((s.get('a')).state, 'ended');
  assert.equal(s.accept('a', 'agent-2', 'Ben'), null);
});

test('the queue has a size limit', () => {
  const s = new Tickets(clock().now);
  for (let i = 0; i < MAX_WAITING; i++) assert.ok(s.create(ticket(`t${i}`, i)));
  assert.equal(s.create(ticket('one-too-many', 999)), false);
});
