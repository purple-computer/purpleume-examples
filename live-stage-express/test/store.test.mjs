import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HAND_TTL_SECONDS, newStageIdentity, STAGE_MAX, StageStore } from '../store.mjs';

function clock() {
  let now = 1_000_000;
  return { now: () => now, tick: (ms) => (now += ms) };
}

test('a new viewer is in the audience, with the name given', () => {
  const s = new StageStore();
  const v = s.touch('v-1', 'Ada');
  assert.equal(v.state, 'audience');
  assert.equal(v.name, 'Ada');
  assert.equal(s.touch('v-1').name, 'Ada', 'the name stays when none is given');
});

test('raising and lowering a hand; hands are listed oldest first', () => {
  const c = clock();
  const s = new StageStore(c.now);
  s.setHand('v-2', true);
  c.tick(10);
  s.setHand('v-1', true);
  assert.deepEqual(s.list().hands.map((v) => v.id), ['v-2', 'v-1']);
  assert.equal(s.setHand('v-2', false).state, 'audience');
  assert.deepEqual(s.list().hands.map((v) => v.id), ['v-1']);
});

test('a hand whose page stopped asking disappears', () => {
  const c = clock();
  const s = new StageStore(c.now);
  s.setHand('v-1', true);
  c.tick(HAND_TTL_SECONDS * 1000 + 1);
  assert.equal(s.list().hands.length, 0);
  assert.equal(s.bring('v-1', 'v-1.stage-x').status, 'not_raised');
});

test('bring: only raised hands, at most STAGE_MAX on stage', () => {
  const s = new StageStore();
  assert.equal(s.bring('v-0', 'x').status, 'not_raised');
  for (let i = 0; i <= STAGE_MAX; i++) s.setHand(`v-${i}`, true);
  for (let i = 0; i < STAGE_MAX; i++) assert.deepEqual(s.bring(`v-${i}`, `v-${i}.stage-a`), { status: 'ok', identity: `v-${i}.stage-a` });
  assert.equal(s.bring(`v-${STAGE_MAX}`, 'y').status, 'full');
  assert.equal(s.list().stage.length, STAGE_MAX);
  assert.equal(s.setHand('v-0', false).state, 'stage', 'lowering the hand does not leave the stage');
});

test('sendBack returns the stage identity once', () => {
  const s = new StageStore();
  s.setHand('v-1', true);
  s.bring('v-1', 'v-1.stage-a');
  assert.equal(s.sendBack('v-1'), 'v-1.stage-a');
  assert.equal(s.sendBack('v-1'), null);
  assert.equal(s.touch('v-1').state, 'audience');
});

test('stage identities are new each turn', () => {
  const a = newStageIdentity('v-1');
  assert.match(a, /^v-1\.stage-[0-9a-f]{8}$/);
  assert.notEqual(a, newStageIdentity('v-1'));
});

test('hit counts in a fixed window', () => {
  const c = clock();
  const s = new StageStore(c.now);
  assert.ok(s.hit('k', 2, 60));
  assert.ok(s.hit('k', 2, 60));
  assert.ok(!s.hit('k', 2, 60));
  c.tick(60_001);
  assert.ok(s.hit('k', 2, 60));
});
