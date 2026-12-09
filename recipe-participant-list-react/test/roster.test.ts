// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { addLine, displayName, filterByName, leftNotice, LOG_KEEP, QUALITY, sourceState } from '../src/roster';

describe('roster', () => {
  test('a source is on, muted or off', () => {
    expect(sourceState(undefined)).toBe('off');
    expect(sourceState({ muted: true })).toBe('muted');
    expect(sourceState({ muted: false })).toBe('on');
  });

  test('the name falls back to the identity', () => {
    expect(displayName({ name: 'Ana', identity: 'user-1' })).toBe('Ana');
    expect(displayName({ name: undefined, identity: 'user-1' })).toBe('user-1');
  });

  test('search matches part of the name, ignoring case', () => {
    const people = [
      { name: 'Ana Lima', identity: 'user-1' },
      { name: 'Bo', identity: 'user-2' },
      { name: undefined, identity: 'user-3' },
    ];
    expect(filterByName(people, 'lim').map((p) => p.identity)).toEqual(['user-1']);
    expect(filterByName(people, '  BO ').map((p) => p.identity)).toEqual(['user-2']);
    expect(filterByName(people, 'user-3').map((p) => p.identity)).toEqual(['user-3']);
    expect(filterByName(people, '')).toBe(people);
  });

  test('each reason of participantLeft has its own words, with a default', () => {
    expect(leftNotice('Bo', 'left')).toBe('Bo left the call');
    expect(leftNotice('Bo', 'kicked')).toBe('Bo was removed from the call');
    expect(leftNotice('Bo', 'banned')).toContain('cannot rejoin');
    expect(leftNotice('Bo', 'timeout')).toContain('lost their connection');
    expect(leftNotice('Bo', 'something_new')).toBe('Bo left');
    expect(leftNotice('Bo', undefined)).toBe('Bo left');
  });

  test('words for every connection quality, and a log that keeps the newest lines', () => {
    expect(Object.keys(QUALITY)).toEqual(['excellent', 'good', 'poor', 'lost']);
    let log = addLine([], 'first', 0, 0);
    for (let i = 1; i < LOG_KEEP + 3; i++) log = addLine(log, `line ${i}`, i, i);
    expect(log).toHaveLength(LOG_KEEP);
    expect(log.at(-1)?.text).toBe(`line ${LOG_KEEP + 2}`);
  });
});
