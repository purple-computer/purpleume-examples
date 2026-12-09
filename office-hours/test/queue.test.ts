import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MemoryStore } from '../lib/memory-store';
import type { Entry, Store } from '../lib/queue';
import { RedisStore } from '../lib/redis-store';
import { fakeRedis } from './fake-redis';

const entry = (id: string, name = id): Entry => ({ id, name, question: `q ${id}`, joinedAt: 0, status: 'waiting' });

for (const [kind, make] of [
  ['memory', () => new MemoryStore()],
  ['redis', () => new RedisStore(fakeRedis())],
] as [string, () => Store][]) {
  test(`${kind}: first come, first called; places move up as others are called or leave`, async () => {
    const s = make();
    for (const id of ['a', 'b', 'c']) await s.add(entry(id));
    assert.deepEqual(await Promise.all(['a', 'b', 'c'].map((id) => s.position(id))), [1, 2, 3]);

    const called = await s.callNext('room-1', 1000);
    assert.equal(called?.id, 'a');
    assert.equal(called?.status, 'called');
    assert.equal(called?.room, 'room-1');
    assert.equal(await s.position('a'), 0);
    assert.equal((await s.current())?.id, 'a');
    assert.equal(await s.position('c'), 2);

    await s.remove('b');
    assert.equal(await s.get('b'), null);
    assert.equal(await s.position('c'), 1);
    assert.deepEqual((await s.waiting()).map((e) => e.id), ['c']);
  });

  test(`${kind}: finishing a conversation forgets the entry and notes how long it took`, async () => {
    const s = make();
    await s.add(entry('a', 'Ana'));
    await s.callNext('room-1', 1000);
    // Leaving the line while being helped does not lose the conversation.
    await s.remove('a');
    assert.equal((await s.current())?.id, 'a');
    const done = await s.finishCurrent(1000 + 125_000);
    assert.equal(done?.id, 'a');
    assert.equal(await s.current(), null);
    assert.equal(await s.get('a'), null);
    assert.deepEqual(await s.helped(), [{ name: 'Ana', question: 'q a', at: 1000, seconds: 125 }]);
    assert.equal(await s.finishCurrent(0), null);
    assert.equal(await s.callNext('room-2', 0), null);
  });
}
