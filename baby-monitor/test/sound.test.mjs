import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SoundAlarm, levelDb } from '../sound.mjs';

test('levelDb: full scale, half, silence', () => {
  assert.equal(levelDb(new Float32Array([1, -1, 1, -1])), 0);
  assert.ok(Math.abs(levelDb(new Float32Array([0.5, -0.5])) - -6.02) < 0.01);
  assert.equal(levelDb(new Float32Array(4)), -Infinity);
  assert.equal(levelDb(new Float32Array(0)), -Infinity);
});

test('the alarm rings after the level stays loud for holdMs', () => {
  const alarm = new SoundAlarm({ thresholdDb: -30, holdMs: 1000, cooldownMs: 10_000 });
  assert.equal(alarm.push(-20, 0), false);
  assert.equal(alarm.push(-20, 500), false);
  assert.equal(alarm.push(-20, 1000), true);
  assert.equal(alarm.push(-20, 1200), false, 'rings once');
});

test('a short noise does not ring', () => {
  const alarm = new SoundAlarm({ thresholdDb: -30, holdMs: 1000 });
  assert.equal(alarm.push(-10, 0), false);
  assert.equal(alarm.push(-10, 800), false);
  assert.equal(alarm.push(-60, 900), false);
  assert.equal(alarm.push(-10, 1000), false, 'the quiet moment started the count again');
  assert.equal(alarm.push(-10, 1999), false);
  assert.equal(alarm.push(-10, 2000), true);
});

test('after ringing it waits for the cool-down', () => {
  const alarm = new SoundAlarm({ thresholdDb: -30, holdMs: 0, cooldownMs: 10_000 });
  assert.equal(alarm.push(-20, 0), true);
  assert.equal(alarm.push(-60, 1000), false);
  assert.equal(alarm.push(-20, 5000), false, 'still cooling down');
  assert.equal(alarm.push(-20, 10_000), true);
});

test('the threshold itself counts as loud', () => {
  const alarm = new SoundAlarm({ thresholdDb: -30, holdMs: 0 });
  assert.equal(alarm.push(-30, 0), true);
});
