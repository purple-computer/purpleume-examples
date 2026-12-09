import assert from 'node:assert/strict';
import { test } from 'node:test';

import { columns, pageCount, pageOf } from '../../app/javascript/layout.js';
import { HOLD_MS, initialSpeakerState, nextSpeaker, SWITCH_MS } from '../../app/javascript/speaker.js';

test('columns grow with the square root of the tiles', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9, 10].map(columns), [1, 1, 2, 2, 2, 3, 3, 4]);
});

test('pages of nine, and a page past the end moves back', () => {
  const items = Array.from({ length: 20 }, (_, i) => i);
  assert.equal(pageCount(20), 3);
  assert.equal(pageCount(0), 1);
  assert.deepEqual(pageOf(items, 2).items, [18, 19]);
  assert.equal(pageOf(items.slice(0, 5), 2).page, 0);
  assert.equal(pageOf(items, -1).page, 0);
});

/** Feeds the same levels every 150 ms for `ms`. */
function feed(state, raw, from, ms) {
  let s = state;
  for (let t = from; t <= from + ms; t += 150) s = nextSpeaker(s, raw, t);
  return s;
}

test('the loudest voice above the threshold takes the highlight when nobody holds it', () => {
  const s = feed(initialSpeakerState, { a: 0.2, b: 0.05 }, 0, 300);
  assert.equal(s.speaker, 'a');
  assert.equal(feed(initialSpeakerState, { a: 0.001 }, 0, 1000).speaker, undefined);
});

test('a new voice must be the loudest for a while before the highlight moves', () => {
  let s = feed(initialSpeakerState, { a: 0.2, b: 0 }, 0, 600);
  s = feed(s, { a: 0.1, b: 0.3 }, 750, SWITCH_MS - 300);
  assert.equal(s.speaker, 'a');
  s = feed(s, { a: 0.1, b: 0.3 }, 750 + SWITCH_MS, 600);
  assert.equal(s.speaker, 'b');
});

test('the highlight stays through a short pause and goes after a long one', () => {
  let s = feed(initialSpeakerState, { a: 0.2 }, 0, 600);
  s = feed(s, { a: 0 }, 750, HOLD_MS - 600);
  assert.equal(s.speaker, 'a');
  s = feed(s, { a: 0 }, 750 + HOLD_MS, 900);
  assert.equal(s.speaker, undefined);
});

test('someone who left loses the highlight', () => {
  const s = feed(initialSpeakerState, { a: 0.2 }, 0, 600);
  assert.equal(nextSpeaker(s, {}, 1000).speaker, undefined);
});
