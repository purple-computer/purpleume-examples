import assert from 'node:assert/strict';
import { test } from 'node:test';

import { answers, apply, clock, decode, encode, phaseAt } from '../lib/timer';

const MIN = 60_000;

test('the phase follows the start time: focus, break, next round', () => {
  const t = { focus: 25, rest: 5, startedAt: 1_000_000 };
  assert.deepEqual(phaseAt(null, 0), { phase: 'idle', remainingMs: 0, round: 0 });
  assert.deepEqual(phaseAt(t, t.startedAt), { phase: 'focus', remainingMs: 25 * MIN, round: 1 });
  assert.deepEqual(phaseAt(t, t.startedAt + 24 * MIN), { phase: 'focus', remainingMs: MIN, round: 1 });
  assert.deepEqual(phaseAt(t, t.startedAt + 25 * MIN), { phase: 'break', remainingMs: 5 * MIN, round: 1 });
  assert.deepEqual(phaseAt(t, t.startedAt + 31 * MIN), { phase: 'focus', remainingMs: 24 * MIN, round: 2 });
  assert.equal(clock(61_500), '01:02');
});

test('a message carries the elapsed time, so two pages agree whatever their clocks say', () => {
  const sender = { focus: 25, rest: 5, startedAt: 5_000_000 };
  const sentAt = sender.startedAt + 7 * MIN;
  const message = decode(encode('state', sender, sentAt))!;
  // The receiver's clock is an hour off; it applies the message 200 ms later.
  const receivedAt = sentAt + 3600_000 + 200;
  const mine = apply(message, receivedAt)!;
  assert.equal(phaseAt(mine, receivedAt).remainingMs, phaseAt(sender, sentAt).remainingMs);
  assert.equal(apply(decode(encode('stop', null, 0))!, 0), null);
});

test('messages from other participants are checked before use', () => {
  for (const bad of ['', 'nope', '[]', '{}', '{"action":"start"}', '{"action":"start","focus":0,"rest":5,"elapsedMs":0}', '{"action":"start","focus":25,"rest":500,"elapsedMs":0}', '{"action":"start","focus":2.5,"rest":5,"elapsedMs":0}', '{"action":"state","focus":25,"rest":5,"elapsedMs":-1}', '{"action":"state","focus":25,"rest":5,"elapsedMs":"1"}', '{"action":"reset"}']) {
    assert.equal(decode(bad), null, bad);
  }
  assert.deepEqual(decode('{"action":"start","focus":50,"rest":10,"elapsedMs":0}'), { action: 'start', focus: 50, rest: 10, elapsedMs: 0 });
});

test('a few pages answer a newcomer: the smallest identities among those already there', () => {
  assert.equal(answers('s-a', ['s-b', 's-c'], 's-c'), true);
  assert.equal(answers('s-b', ['s-a', 's-c', 's-d', 's-e'], 's-e'), true);
  assert.equal(answers('s-d', ['s-a', 's-b', 's-c', 's-e'], 's-e'), false);
  // The newcomer itself is not counted, even with the smallest identity.
  assert.equal(answers('s-d', ['s-0', 's-a', 's-b'], 's-0'), true);
});
