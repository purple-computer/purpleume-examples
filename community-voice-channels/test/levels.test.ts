import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HOLD_MS, rms, speaking } from '../lib/levels';

test('rms of a block of samples', () => {
  assert.equal(rms([]), 0);
  assert.ok(Math.abs(rms([0.5, -0.5, 0.5, -0.5]) - 0.5) < 1e-9);
});

test('speaking: above the level, held for a moment after it drops, forgotten when the track goes', () => {
  const last = new Map<string, number>();
  assert.deepEqual([...speaking(new Map([['a', 0.1], ['b', 0.001]]), last, 1000)], ['a']);
  assert.deepEqual([...speaking(new Map([['a', 0.001], ['b', 0.001]]), last, 1000 + HOLD_MS - 50)], ['a']);
  assert.deepEqual([...speaking(new Map([['a', 0.001], ['b', 0.001]]), last, 1000 + HOLD_MS + 50)], []);
  speaking(new Map([['b', 0.001]]), last, 3000);
  assert.ok(!last.has('a'));
});
