import { describe, expect, test } from 'vitest';
import type { TrackState } from '@purpleume/react';

import { candidateStatus, decodeWarning, encodeWarning, surfaceProblem, WARNING_MAX } from '../src/exam';

const on = { muted: false } as TrackState;
const muted = { muted: true } as TrackState;

describe('surfaceProblem', () => {
  test('the entire screen passes; a window or a tab does not', () => {
    expect(surfaceProblem({ displaySurface: 'monitor' })).toBeNull();
    expect(surfaceProblem({ displaySurface: 'window' })).toMatch(/window/);
    expect(surfaceProblem({ displaySurface: 'browser' })).toMatch(/tab/);
  });

  test('a browser that does not say is accepted', () => {
    expect(surfaceProblem({})).toBeNull();
    expect(surfaceProblem(undefined)).toBeNull();
  });
});

describe('candidateStatus', () => {
  test('all three on: no flags', () => {
    expect(candidateStatus({ camera: on, microphone: on, screen: on })).toEqual({ camera: true, microphone: true, screen: true, flags: [] });
  });

  test('a stopped screen share and a muted camera are flagged', () => {
    expect(candidateStatus({ camera: muted, microphone: on, screen: undefined }).flags).toEqual(['camera off', 'screen not shared']);
    expect(candidateStatus({ camera: undefined, microphone: undefined, screen: undefined }).flags).toEqual(['camera off', 'microphone off', 'screen not shared']);
  });
});

describe('warnings', () => {
  test('round trip and length cap', () => {
    expect(decodeWarning(encodeWarning('Eyes on your screen'), { identity: 'proctor-1' })).toBe('Eyes on your screen');
    expect(decodeWarning(encodeWarning('x'.repeat(WARNING_MAX + 10)), { identity: 'proctor-1' })).toHaveLength(WARNING_MAX);
  });

  test('only from a proctor, or from your server (no from)', () => {
    expect(decodeWarning(encodeWarning('hi'), { identity: 'candidate-2' })).toBeNull();
    expect(decodeWarning(encodeWarning('Five minutes left'), undefined)).toBe('Five minutes left');
  });

  test('bad payloads are dropped', () => {
    for (const bad of ['hi', '{}', 'null', '{"text":3}', '{"text":"  "}', JSON.stringify({ text: 'x'.repeat(WARNING_MAX + 1) })]) {
      expect(decodeWarning(bad, { identity: 'proctor-1' })).toBeNull();
    }
  });
});
