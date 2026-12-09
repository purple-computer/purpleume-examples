import assert from 'node:assert/strict';
import { test } from 'vitest';

import { MemoryStore } from '../src/lib/server/memory-store.ts';
import { HAND_TTL_SECONDS, STAGE_MAX, newStageIdentity } from '../src/lib/server/store.ts';

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (seconds: number) => (now += seconds * 1000) };
}

test('a new viewer is in the audience, with the name they gave', async () => {
  const s = new MemoryStore(clock().now);
  const v = await s.touch('a', 'Ann');
  assert.equal(v.state, 'audience');
  assert.equal(v.name, 'Ann');
  // Touching without a name keeps the name.
  assert.equal((await s.touch('a')).name, 'Ann');
});

test('raised hands are listed oldest first; a lowered hand is not', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.setHand('a', true);
  c.advance(1);
  await s.setHand('b', true);
  c.advance(1);
  await s.setHand('c', true);
  await s.setHand('b', false);
  assert.deepEqual((await s.list()).hands.map((v) => v.id), ['a', 'c']);
});

test('raising a hand twice keeps its place in the line', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.setHand('a', true);
  c.advance(1);
  await s.setHand('b', true);
  c.advance(1);
  await s.setHand('a', true);
  assert.deepEqual((await s.list()).hands.map((v) => v.id), ['a', 'b']);
});

test('a hand whose page stopped asking is dropped from the list, and cannot be brought on stage', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  await s.setHand('a', true);
  c.advance(HAND_TTL_SECONDS + 1);
  assert.deepEqual((await s.list()).hands, []);
  assert.deepEqual(await s.bring('a', 'a.stage-1'), { status: 'not_raised' });
  // The page asks again: the hand is back.
  await s.touch('a');
  assert.deepEqual((await s.list()).hands.map((v) => v.id), ['a']);
});

test('only a raised hand can be brought on stage', async () => {
  const s = new MemoryStore(clock().now);
  await s.touch('a');
  assert.deepEqual(await s.bring('a', 'a.stage-1'), { status: 'not_raised' });
  assert.deepEqual(await s.bring('nobody', 'x'), { status: 'not_raised' });
});

test('bringing on stage gives the stage identity, takes the hand down, and lowering it later does not leave the stage', async () => {
  const s = new MemoryStore(clock().now);
  await s.setHand('a', true);
  assert.deepEqual(await s.bring('a', 'a.stage-1'), { status: 'ok', identity: 'a.stage-1' });
  const v = await s.touch('a');
  assert.equal(v.state, 'stage');
  assert.equal(v.stageIdentity, 'a.stage-1');
  const list = await s.list();
  assert.deepEqual(list.hands, []);
  assert.deepEqual(list.stage.map((x) => x.id), ['a']);
  assert.equal((await s.setHand('a', false)).state, 'stage');
});

test('the stage takes STAGE_MAX guests', async () => {
  const s = new MemoryStore(clock().now);
  for (let i = 0; i <= STAGE_MAX; i++) await s.setHand(`v${i}`, true);
  for (let i = 0; i < STAGE_MAX; i++) assert.equal((await s.bring(`v${i}`, `v${i}.stage`)).status, 'ok');
  assert.deepEqual(await s.bring(`v${STAGE_MAX}`, 'x'), { status: 'full' });
  await s.sendBack('v0');
  assert.equal((await s.bring(`v${STAGE_MAX}`, 'x')).status, 'ok');
});

test('sending back returns the stage identity once, and the viewer is in the audience', async () => {
  const s = new MemoryStore(clock().now);
  await s.setHand('a', true);
  await s.bring('a', 'a.stage-1');
  assert.equal(await s.sendBack('a'), 'a.stage-1');
  assert.equal(await s.sendBack('a'), null);
  const v = await s.touch('a');
  assert.equal(v.state, 'audience');
  assert.equal(v.stageIdentity, '');
  assert.deepEqual((await s.list()).stage, []);
});

test('each turn on stage has a new identity', () => {
  const a = newStageIdentity('v-00000000-0000-0000-0000-000000000000');
  const b = newStageIdentity('v-00000000-0000-0000-0000-000000000000');
  assert.notEqual(a, b);
  // The characters an identity may use.
  assert.match(a, /^[A-Za-z0-9_.:@-]{1,128}$/);
});

test('rate limit: requests over the limit in the window are refused, then allowed again', async () => {
  const c = clock();
  const s = new MemoryStore(c.now);
  for (let i = 0; i < 3; i++) assert.equal(await s.hit('k', 3, 60), true);
  assert.equal(await s.hit('k', 3, 60), false);
  assert.equal(await s.hit('other', 3, 60), true);
  c.advance(61);
  assert.equal(await s.hit('k', 3, 60), true);
});
