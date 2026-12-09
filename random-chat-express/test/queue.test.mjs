import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MatchQueue, RECENT_MS } from '../queue.mjs';

function queueAt(start = 1_000_000) {
  const clock = { t: start };
  let n = 0;
  const q = new MatchQueue({ now: () => clock.t, newRoom: () => `rc-${++n}` });
  return { q, clock };
}

test('the first visitor waits, the second is paired with them in one room', async () => {
  const { q } = queueAt();
  const a = q.match('a', '', 1000);
  const b = await q.match('b', '', 1000);
  assert.deepEqual(b, { status: 'matched', room: 'rc-1', peer: 'a' });
  assert.deepEqual(await a, { status: 'matched', room: 'rc-1', peer: 'b' });
  assert.equal(q.call('a').room, 'rc-1');
  assert.equal(q.call('b').peer, 'a');
});

test('nobody comes: the request answers waiting when the hold time is over', async () => {
  const { q } = queueAt();
  assert.deepEqual(await q.match('a', '', 20), { status: 'waiting' });
  assert.equal(q.waiting.size, 0);
});

test('a closed request leaves the line', async () => {
  const { q } = queueAt();
  const gone = new AbortController();
  const a = q.match('a', '', 5000, gone.signal);
  gone.abort();
  assert.deepEqual(await a, { status: 'waiting' });
  // b is not paired with a, who left.
  assert.deepEqual(await q.match('b', '', 10), { status: 'waiting' });
});

test('two people who just talked are not paired again for a while', async () => {
  const { q, clock } = queueAt();
  const a = q.match('a', '', 1000);
  await q.match('b', '', 1000);
  await a;
  q.leave('a');
  q.leave('b');
  const again = q.match('a', '', 20);
  assert.deepEqual(await q.match('b', '', 20), { status: 'waiting' });
  assert.deepEqual(await again, { status: 'waiting' });

  clock.t += RECENT_MS + 1;
  const later = q.match('a', '', 1000);
  assert.equal((await q.match('b', '', 1000)).status, 'matched');
  assert.equal((await later).status, 'matched');
});

test('a banned visitor (by id or IP address) is refused and nobody is paired with them', async () => {
  const { q } = queueAt();
  q.ban('a', '203.0.113.5');
  assert.deepEqual(await q.match('a', '', 10), { status: 'banned' });
  assert.deepEqual(await q.match('c', '203.0.113.5', 10), { status: 'banned' });
  const b = q.match('b', '198.51.100.1', 20);
  assert.deepEqual(await b, { status: 'waiting' });
});

test('leaving ends the call for tokens but keeps it for a report', async () => {
  const { q } = queueAt();
  const a = q.match('a', '', 1000);
  await q.match('b', '', 1000);
  await a;
  q.leave('a');
  assert.equal(q.call('a').active, false);
  assert.equal(q.call('a').peer, 'b');
});

test('a second request of the same visitor replaces the first', async () => {
  const { q } = queueAt();
  const first = q.match('a', '', 5000);
  const second = q.match('a', '', 5000);
  assert.deepEqual(await first, { status: 'waiting' });
  assert.equal((await q.match('b', '', 10)).status, 'matched');
  assert.equal((await second).status, 'matched');
});
