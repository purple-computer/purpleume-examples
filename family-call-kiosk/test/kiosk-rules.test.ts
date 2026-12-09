import { describe, expect, test } from 'vitest';

import { afterPoll, AUTO_ANSWER_SECONDS, autoAnswerLeft, callerGone, initial, loadSettings, saveSettings, type Screen } from '../src/kiosk-rules';
import { OVER } from '../src/FamilyCall';

const ring = (callId = 'a', secondsLeft = 40) => ({ callId, callerName: 'Ana', secondsLeft });

describe('the kiosk screen after a poll', () => {
  test('a ring arrives: ringing since now; the same ring keeps its start', () => {
    const r1 = afterPoll({ kind: 'idle' }, ring(), 1000);
    expect(r1).toEqual({ kind: 'ringing', ring: ring(), since: 1000 });
    expect(afterPoll(r1, ring('a', 37), 4000)).toEqual({ kind: 'ringing', ring: ring('a', 37), since: 1000 });
    expect(afterPoll(r1, ring('b'), 5000)).toMatchObject({ ring: { callId: 'b' }, since: 5000 });
  });

  test('the ring stops (cancelled, missed): back to idle', () => {
    expect(afterPoll({ kind: 'ringing', ring: ring(), since: 0 }, null, 9000)).toEqual({ kind: 'idle' });
  });

  test('a call and the setup are not changed by polls', () => {
    const call: Screen = { kind: 'call', callId: 'a', callerName: 'Ana' };
    expect(afterPoll(call, ring('b'), 0)).toBe(call);
    expect(afterPoll({ kind: 'setup' }, ring(), 0)).toEqual({ kind: 'setup' });
  });
});

describe('auto-answer and hanging up', () => {
  test('counts down from AUTO_ANSWER_SECONDS when on, null when off', () => {
    expect(autoAnswerLeft({ autoAnswer: false }, 0, 5000)).toBeNull();
    expect(autoAnswerLeft({ autoAnswer: true }, 0, 0)).toBe(AUTO_ANSWER_SECONDS);
    expect(autoAnswerLeft({ autoAnswer: true }, 0, 3500)).toBe(AUTO_ANSWER_SECONDS - 3);
    expect(autoAnswerLeft({ autoAnswer: true }, 0, 60_000)).toBe(0);
  });

  test('the call ends for the kiosk once the caller was there and left', () => {
    expect(callerGone(0, false)).toBe(false);
    expect(callerGone(1, true)).toBe(false);
    expect(callerGone(0, true)).toBe(true);
  });

  test('what the caller reads when the call is over', () => {
    expect(OVER.declined).toMatch(/not now/);
    expect(OVER.missed).toBe('Nobody answered.');
    expect(OVER.ringing).toBeUndefined();
    expect(OVER.answered).toBeUndefined();
  });
});

describe('settings on the tablet', () => {
  test('saved and loaded; anything else is no settings', () => {
    const box = new Map<string, string>();
    const storage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
    expect(loadSettings(storage)).toBeNull();
    saveSettings(storage, { secret: 's'.repeat(24), name: 'Grandma', autoAnswer: true });
    expect(loadSettings(storage)).toEqual({ secret: 's'.repeat(24), name: 'Grandma', autoAnswer: true });
    box.set('family-kiosk', '{oops');
    expect(loadSettings(storage)).toBeNull();
    expect(initial(' ana')).toBe('A');
    expect(initial('')).toBe('?');
  });
});
