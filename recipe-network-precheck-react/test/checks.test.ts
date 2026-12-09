// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { bestRegion, levelOf, verdictFor, warnings } from '../src/checks';

describe('checks', () => {
  test('the verdict follows the round trip and the jitter', () => {
    expect(verdictFor(40, 5)).toBe('good');
    expect(verdictFor(40, 50)).toBe('fair');
    expect(verdictFor(200, 10)).toBe('fair');
    expect(verdictFor(320, 10)).toBe('poor');
    expect(verdictFor(100, 120)).toBe('poor');
  });

  test('the best region is the one with the lowest round trip; failures are skipped', () => {
    const results = [
      { id: 'global', name: 'Global', rttMs: 80, jitterMs: 3 },
      { id: 'eu', name: 'Europe', error: 'timeout: no answer' },
      { id: 'us', name: 'US', rttMs: 20, jitterMs: 2 },
    ];
    expect(bestRegion(results)?.id).toBe('us');
    expect(bestRegion([{ id: 'eu', name: 'Europe', error: 'x' }])).toBeUndefined();
  });

  test('the level is 0 for silence and grows with the signal', () => {
    expect(levelOf(new Uint8Array(512).fill(128))).toBe(0);
    expect(levelOf([])).toBe(0);
    const loud = Uint8Array.from({ length: 512 }, (_, i) => (i % 2 ? 228 : 28));
    expect(levelOf(loud)).toBeGreaterThan(0.7);
    expect(levelOf(new Uint8Array(512).fill(255))).toBeLessThanOrEqual(1);
  });

  test('warnings say what is wrong, and nothing when all is well', () => {
    expect(warnings({ camera: 'ok', microphone: 'ok', heard: true, network: 'good' })).toEqual([]);
    expect(warnings({ camera: 'failed', microphone: 'ok', heard: false, network: 'poor' })).toHaveLength(3);
    expect(warnings({ camera: 'ok', microphone: 'failed', heard: false, network: 'failed' })[1]).toContain('could not be reached');
  });
});
