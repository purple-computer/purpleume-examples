import assert from 'node:assert/strict';
import { test } from 'node:test';

import { barsFor, describeQuality, networkNotice, PoorWatch } from '../src/quality.ts';

test('bars for each quality', () => {
  assert.deepEqual((['excellent', 'good', 'poor', 'lost'] as const).map(barsFor), [3, 2, 1, 0]);
});

test('whose link is weak', () => {
  assert.equal(describeQuality('poor', false), 'Their connection is weak, not yours');
  assert.match(describeQuality('poor', true), /Wi-Fi/);
  assert.equal(describeQuality('good', true), 'Your connection is fine');
  assert.equal(describeQuality('lost', false), 'No media is getting through from them');
});

test('the suggestion comes after 20 seconds of weak quality, once per spell', () => {
  const w = new PoorWatch();
  assert.equal(w.update('poor', 0), false);
  assert.equal(w.check(19_999), false);
  assert.equal(w.update('lost', 20_000), true);
  assert.equal(w.check(40_000), false);
  // Good again, then weak again: a new spell.
  assert.equal(w.update('good', 41_000), false);
  assert.equal(w.update('poor', 50_000), false);
  assert.equal(w.check(70_000), true);
});

test('a short weak spell says nothing', () => {
  const w = new PoorWatch();
  w.update('poor', 0);
  w.update('excellent', 10_000);
  assert.equal(w.check(30_000), false);
});

test('network changes in words', () => {
  const wifi = { type: 'wifi', isConnected: true };
  const cell = { type: 'cellular', isConnected: true };
  const none = { type: 'none', isConnected: false };
  assert.equal(networkNotice(undefined, wifi), undefined);
  assert.match(networkNotice(wifi, cell)!, /Wi-Fi to mobile data/);
  assert.equal(networkNotice(cell, wifi), 'Back on Wi-Fi.');
  assert.match(networkNotice(wifi, none)!, /No network/);
  assert.equal(networkNotice(none, cell), 'Online again.');
  assert.equal(networkNotice(wifi, { type: 'wifi', isConnected: true }), undefined);
});
