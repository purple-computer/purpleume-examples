import assert from 'node:assert/strict';
import { test } from 'node:test';

import { presenceUpdate } from '../lib/billing.ts';
import { MemoryStore } from '../lib/memory-store.ts';
import type { Reading } from '../lib/store.ts';
import { endReading, sweep } from '../lib/sweep.ts';
import { pendingReading, READING_ID, T0 } from './helpers.ts';

const S0 = T0 / 1000;

function stubs(fail = false) {
  const closed: string[] = [];
  const settled: Array<{ id: string; amount: number }> = [];
  return {
    closed,
    settled,
    deps: {
      closeRoom: async (room: string) => {
        closed.push(room);
      },
      settle: async (r: Reading, amount: number) => {
        if (fail) throw new Error('network');
        settled.push({ id: r.id, amount });
        return amount > 0 ? ('charged' as const) : ('released' as const);
      },
    },
  };
}

async function authorized() {
  const store = new MemoryStore(() => T0);
  await store.create(pendingReading());
  await store.authorize(READING_ID, 'pi_1', T0);
  return store;
}

async function both(store: MemoryStore, from: number, to?: number) {
  for (const [sid, identity] of [['pa_c', 'client'], ['pa_r', 'reader']]) {
    await store.addPresence(READING_ID, presenceUpdate({ type: 'participant.joined', created: S0 + from, sid, identity }));
    if (to !== undefined) await store.addPresence(READING_ID, presenceUpdate({ type: 'participant.left', created: S0 + to, sid, identity, durationSeconds: to - from }));
  }
}

test('used-up minutes end the reading and close the room, then the minutes are charged', async () => {
  const store = await authorized();
  const { deps, closed, settled } = stubs();
  await both(store, 0);
  assert.deepEqual(await sweep(store, deps, T0 + 300_000), []);
  assert.deepEqual(await sweep(store, deps, T0 + 600_000), [`${READING_ID}:ended:limit`]);
  assert.deepEqual(closed, [`reading-${READING_ID}`]);
  // The room closed; the left events arrive.
  for (const [sid, identity] of [['pa_c', 'client'], ['pa_r', 'reader']]) {
    await store.addPresence(READING_ID, presenceUpdate({ type: 'participant.left', created: S0 + 602, sid, identity, durationSeconds: 602 }));
  }
  assert.deepEqual(await sweep(store, deps, T0 + 603_000), [`${READING_ID}:charged:10`]);
  assert.deepEqual(settled, [{ id: READING_ID, amount: 1500 }]);
  const r = (await store.reading(READING_ID))!;
  assert.equal(r.status, 'charged');
  assert.equal(r.amount, 1500);
  assert.equal(r.billedMinutes, 10);
  // Nothing more happens to it.
  assert.deepEqual(await sweep(store, deps, T0 + 3600_000), []);
});

test('ended by a button: the room is closed and the minutes until then are charged', async () => {
  const store = await authorized();
  const { deps, closed, settled } = stubs();
  await both(store, 0);
  assert.equal(await endReading(store, deps, (await store.reading(READING_ID))!, 'ended_by_client', T0 + 245_000), true);
  assert.equal(await endReading(store, deps, (await store.reading(READING_ID))!, 'ended_by_reader', T0 + 246_000), false);
  assert.equal(closed.length, 1);
  // The left events have not arrived: the server waits, then charges until the end.
  assert.deepEqual(await sweep(store, deps, T0 + 250_000), []);
  assert.deepEqual(await sweep(store, deps, T0 + 305_000), [`${READING_ID}:charged:5`]);
  assert.deepEqual(settled, [{ id: READING_ID, amount: 750 }]);
});

test('ended before any webhook arrived: the late events are still charged', async () => {
  const store = await authorized();
  const { deps, settled } = stubs();
  await endReading(store, deps, (await store.reading(READING_ID))!, 'ended_by_client', T0 + 245_000);
  // No participant event yet: not settled at 0.
  assert.deepEqual(await sweep(store, deps, T0 + 246_000), []);
  assert.deepEqual(settled, []);
  // The events arrive within the minute: 245 s together -> 5 minutes.
  await both(store, 0, 245);
  assert.deepEqual(await sweep(store, deps, T0 + 250_000), [`${READING_ID}:charged:5`]);
  assert.deepEqual(settled, [{ id: READING_ID, amount: 750 }]);
});

test('cancelled before anyone joined: the hold is released', async () => {
  const store = await authorized();
  const { deps, settled } = stubs();
  await endReading(store, deps, (await store.reading(READING_ID))!, 'ended_by_client', T0 + 60_000);
  // No webhook has arrived: the server waits a minute for late events first.
  assert.deepEqual(await sweep(store, deps, T0 + 60_000), []);
  assert.deepEqual(settled, []);
  assert.deepEqual(await sweep(store, deps, T0 + 120_000), [`${READING_ID}:released:0`]);
  assert.deepEqual(settled, [{ id: READING_ID, amount: 0 }]);
  assert.equal((await store.reading(READING_ID))!.status, 'released');
});

test('an empty room ends the reading two minutes later', async () => {
  const store = await authorized();
  const { deps } = stubs();
  await both(store, 0, 200);
  assert.deepEqual(await sweep(store, deps, T0 + 250_000), []);
  assert.deepEqual(await sweep(store, deps, T0 + 320_000), [`${READING_ID}:ended:empty`]);
  assert.deepEqual(await sweep(store, deps, T0 + 320_000), [`${READING_ID}:charged:4`]);
});

test('a failed charge is tried again with the same minutes', async () => {
  const store = await authorized();
  await both(store, 0, 200);
  await endReading(store, stubs().deps, (await store.reading(READING_ID))!, 'ended_by_reader', T0 + 200_000);
  assert.deepEqual(await sweep(store, stubs(true).deps, T0 + 201_000), []);
  const r = (await store.reading(READING_ID))!;
  assert.equal(r.status, 'authorized');
  assert.equal(r.billedMinutes, 4);
  // Late events that change the count meanwhile do not change the charge.
  for (const [sid, identity] of [['pa_c0', 'client'], ['pa_r0', 'reader']]) {
    await store.addPresence(READING_ID, presenceUpdate({ type: 'participant.left', created: S0 + 200, sid, identity, durationSeconds: 400 }));
  }
  const ok = stubs();
  assert.deepEqual(await sweep(store, ok.deps, T0 + 202_000), [`${READING_ID}:charged:4`]);
  assert.deepEqual(ok.settled, [{ id: READING_ID, amount: 600 }]);
});

test('two sweeps at once charge once', async () => {
  const store = await authorized();
  await both(store, 0, 100);
  await endReading(store, stubs().deps, (await store.reading(READING_ID))!, 'ended_by_reader', T0 + 100_000);
  const a = stubs();
  const b = stubs();
  await Promise.all([sweep(store, a.deps, T0 + 101_000), sweep(store, b.deps, T0 + 101_000)]);
  assert.equal(a.settled.length + b.settled.length, 1);
});
