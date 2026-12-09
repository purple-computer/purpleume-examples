import { test } from 'node:test';
import assert from 'node:assert/strict';

import { barsOf, meaningOf, rttVerdict, poorWatch, bestOf } from '../public/quality.js';

test('bars for each quality the SDK reports', () => {
  assert.deepEqual(['excellent', 'good', 'poor', 'lost'].map(barsOf), [3, 2, 1, 0]);
  assert.equal(barsOf('something-new'), 2, 'an unknown value reads as good');
});

test('poor on someone else\'s tile says it is their link', () => {
  assert.match(meaningOf('poor', false), /Your own link is not the problem/);
  assert.match(meaningOf('poor', true), /Wi-Fi/);
  assert.match(meaningOf('lost', true), /from you/);
});

test('round trip verdicts before joining', () => {
  assert.equal(rttVerdict(42).level, 'good');
  assert.equal(rttVerdict(180).level, 'fair');
  assert.equal(rttVerdict(400).level, 'poor');
  assert.equal(rttVerdict(undefined).level, 'unknown');
  assert.match(rttVerdict(42.4).text, /42 ms/);
});

test('the camera suggestion comes once, after 20 seconds of poor quality', () => {
  const w = poorWatch(20_000);
  assert.equal(w.update('poor', 0), false);
  assert.equal(w.check(19_999), false);
  assert.equal(w.check(20_000), true);
  assert.equal(w.check(30_000), false, 'once per spell');
  assert.equal(w.update('lost', 31_000), false, 'lost continues the same spell');
  // Back to good resets it; a new spell needs its own 20 seconds.
  assert.equal(w.update('good', 32_000), false);
  assert.equal(w.update('poor', 40_000), false);
  assert.equal(w.update('poor', 59_999), false);
  assert.equal(w.update('poor', 60_000), true);
});

test('the nearest edge is the one with the lowest round trip; failures are skipped', () => {
  const best = bestOf([
    { status: 'fulfilled', value: { name: 'Tokyo', rttMs: 12 } },
    { status: 'rejected', reason: new Error('timeout') },
    { status: 'fulfilled', value: { name: 'Fremont', rttMs: 110 } },
  ]);
  assert.equal(best.name, 'Tokyo');
  assert.equal(bestOf([{ status: 'rejected', reason: new Error('x') }]), null);
});
