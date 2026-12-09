import { expect, test } from 'vitest';

import { columns, pageCount, pageOf } from '../src/lib/layout.ts';
import { HOLD_MS, initialSpeakerState, nextSpeaker, SWITCH_MS, type SpeakerState } from '../src/lib/speaker.ts';

test('the grid gets wider as people join', () => {
  expect([0, 1, 2, 3, 4, 5, 9, 10, 16].map(columns)).toEqual([1, 1, 2, 2, 2, 3, 3, 4, 4]);
});

test('past nine tiles the grid has pages, and a page past the end moves back', () => {
  const people = Array.from({ length: 20 }, (_, i) => i);
  expect(pageCount(20)).toBe(3);
  expect(pageCount(0)).toBe(1);
  expect(pageOf(people, 2)).toEqual({ items: [18, 19], page: 2 });
  expect(pageOf(people.slice(0, 5), 2)).toEqual({ items: [0, 1, 2, 3, 4], page: 0 });
});

/** Feeds the same levels for `ms`, every 150 ms like the page does. */
function run(state: SpeakerState, raw: Record<string, number>, from: number, ms: number): SpeakerState {
  for (let t = from; t <= from + ms; t += 150) state = nextSpeaker(state, raw, t);
  return state;
}

test('the loudest voice above the threshold gets the highlight; silence gets none', () => {
  let s = run(initialSpeakerState, { a: 0.001, b: 0.002 }, 0, 1000);
  expect(s.speaker).toBeUndefined();
  s = run(s, { a: 0.2, b: 0.05 }, 1000, 600);
  expect(s.speaker).toBe('a');
});

test('another voice takes over only after being louder for a while', () => {
  let s = run(initialSpeakerState, { a: 0.2, b: 0 }, 0, 1000);
  expect(s.speaker).toBe('a');
  // One loud moment from b does not move it.
  s = nextSpeaker(s, { a: 0.1, b: 0.9 }, 1100);
  s = nextSpeaker(s, { a: 0.2, b: 0 }, 1250);
  expect(s.speaker).toBe('a');
  s = run(s, { a: 0.05, b: 0.3 }, 1400, SWITCH_MS + 300);
  expect(s.speaker).toBe('b');
});

test('the highlight stays through a short pause and goes after a long one, or when the speaker leaves', () => {
  let s = run(initialSpeakerState, { a: 0.2 }, 0, 600);
  s = run(s, { a: 0 }, 700, HOLD_MS / 2);
  expect(s.speaker).toBe('a');
  s = run(s, { a: 0 }, 700 + HOLD_MS / 2 + 150, HOLD_MS * 2);
  expect(s.speaker).toBeUndefined();

  s = run(initialSpeakerState, { a: 0.2 }, 0, 600);
  s = nextSpeaker(s, {}, 800);
  expect(s.speaker).toBeUndefined();
});
