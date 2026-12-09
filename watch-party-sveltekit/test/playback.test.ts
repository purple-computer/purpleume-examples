import { describe, expect, test } from 'vitest';

import { accept, correction, decode, encode, expectedPosition, micMuted, START } from '../src/lib/playback.ts';

describe('playback messages', () => {
  test('a state goes out whole and comes back the same', () => {
    const payload = encode({ t: 'state', playing: true, position: 12.34567 });
    expect(decode(payload)).toEqual({ t: 'state', playing: true, position: 12.346 });
    expect(decode(encode({ t: 'hello' }))).toEqual({ t: 'hello' });
  });

  test('anything else from another browser is ignored', () => {
    for (const bad of ['', 'not json', 'null', '[]', '{"t":"state"}', '{"t":"state","playing":"yes","position":1}', '{"t":"state","playing":true,"position":-3}', '{"t":"state","playing":true,"position":1e999}', '{"t":"other"}']) {
      expect(decode(bad)).toBeNull();
    }
  });
});

describe('position and drift', () => {
  test('a playing state moves on with time, a paused one stays', () => {
    expect(expectedPosition({ state: { playing: true, position: 10 }, at: 1000 }, 3500)).toBe(12.5);
    expect(expectedPosition({ state: { playing: false, position: 10 }, at: 1000 }, 3500)).toBe(10);
    expect(expectedPosition({ state: { playing: true, position: 10 }, at: 0 }, 60_000, 30)).toBe(30);
  });

  test('a player more than a second away is put back, a closer one is left alone', () => {
    const a = { state: { playing: true, position: 100 }, at: 0 };
    expect(correction(100.5, a, 0)).toBeNull();
    expect(correction(98.5, a, 0)).toBe(100);
    expect(correction(100, a, 4000)).toBe(104);
    expect(correction(0, { state: START, at: 0 }, 9999)).toBeNull();
  });
});

describe('late joiners', () => {
  test('a reply keeps its flag, and only the first reply is applied', () => {
    expect(decode(encode({ t: 'state', playing: true, position: 3, reply: true }))).toEqual({ t: 'state', playing: true, position: 3, reply: true });
    expect(accept({ reply: true }, false)).toBe(true);
    expect(accept({ reply: true }, true)).toBe(false);
    expect(accept({}, true)).toBe(true);
  });
});

describe('microphone while the film plays', () => {
  test('muted while playing only for those who chose it, and Talk opens it', () => {
    expect(micMuted(true, false, false, false)).toBe(false);
    expect(micMuted(true, true, false, false)).toBe(true);
    expect(micMuted(false, true, false, false)).toBe(false);
    expect(micMuted(true, true, true, false)).toBe(false);
    expect(micMuted(false, false, false, true)).toBe(true);
  });
});

describe('the invite in the address', () => {
  test('only #invite= with the characters of an invite', async () => {
    const { inviteFromHash } = await import('../src/lib/session.ts');
    expect(inviteFromHash('#invite=abc_-.DEF')).toBe('abc_-.DEF');
    expect(inviteFromHash('#invite=a b')).toBeNull();
    expect(inviteFromHash('#other=abc')).toBeNull();
  });
});
